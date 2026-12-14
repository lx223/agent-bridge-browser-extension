# Bridge protocol

The extension and the MCP server talk over a local WebSocket (port 17373 by default). The messages on that connection are defined with Protocol Buffers in [`proto/agent_browser_bridge/v2/bridge.proto`](../proto/agent_browser_bridge/v2/bridge.proto). The schema sits at the top of the repository, outside any TypeScript package, so code in other languages can be generated from the same file.

## Messages

Every WebSocket frame is a binary frame holding one encoded message:

- the extension sends `ExtensionMessage`: `Hello` once the socket opens and again when its name changes, a `Response` to each request, a `Ping` every 20 seconds to keep the service worker alive, and `Reloading` just before it reloads to install an update;
- the server sends `ServerMessage`: a `Request` to call a bridge method, a `Pong` for each ping, and `Agents`, the list of agent sessions sharing the bridge, whenever it changes.

Each message is one case of a `oneof`, so either side can add a message type later. Code that receives a type it does not know ignores it.

Tool arguments (`Request.params`) and tool results (`Response.result`) are `google.protobuf.Value`. Their shapes are defined once by the zod schemas in `packages/protocol/src/tools.ts`, `chat.ts` and `ask.ts`. The server publishes those schemas to agents as the MCP tools' input schemas, and the extension checks arguments against them. A value is converted the way `JSON.stringify` would convert it: `undefined` properties are dropped, a `Date` becomes its ISO string, and a missing result becomes `null`.

Timestamps are milliseconds since the epoch, stored as `double` so they arrive as JavaScript numbers.

## TypeScript

`packages/protocol/src/wire.ts` converts between protobuf messages and the plain objects the rest of the code uses (`ExtensionToServer` and `ServerToExtension` in `messages.ts`):

- `encodeExtensionMessage` and `decodeServerMessage` are used by `BridgeClient` in the extension;
- `encodeServerMessage` and `decodeExtensionMessage` are used by `ExtensionBridge` in the server.

Decoders return `undefined` for bytes they cannot read and for messages they do not know, and callers ignore those frames.

The connection between agent sessions that share one bridge (a relay and its host, see [updates.md](updates.md)) is a different link. It stays JSON, validated with the zod schemas in `messages.ts`, so a newer server can still join an older host and take hosting over from it.

## Generating code

The TypeScript code is generated with [buf](https://buf.build) and [protoc-gen-es](https://github.com/bufbuild/protobuf-es), both installed from npm, so nothing else needs to be installed. The runtime is `@bufbuild/protobuf`.

`npm ci` and `npm install` generate the code automatically through the root `postinstall` script. After changing the `.proto` file, regenerate it with:

```bash
npm run generate
```

`packages/protocol/scripts/generate.ts` runs `buf generate` with the plugin settings written in the script, so there are no buf YAML files. The output goes to `packages/protocol/src/gen/`. It is not committed, because generated code is full of comments, which this repository's code does not use.

To generate code in another language, such as Go for a cloud-hosted MCP server, add a plugin entry to the `plugins` list in the script, or run `buf generate proto` with a template of its own. Set Go's import path with buf's managed mode (`managed.override` with `go_package_prefix`) rather than with a `go_package` option in the `.proto` file, so the schema does not name any one language. `Value` maps to `structpb.Value` in Go.

## Changing the schema

`npx buf lint proto` checks the schema against buf's standard rules. Keep changes wire compatible: add fields and message types with new numbers, and never reuse or renumber an existing one.

Bump `PROTOCOL_VERSION` in `packages/protocol/src/constants.ts` only for a change that older code cannot read. The server closes the connection of an extension whose `Hello` has a different version with close code 4001, and also of an extension that still sends version 1's JSON text frames, and it logs that one side needs updating.

## Version history

- **1**: JSON text frames validated with zod.
- **2**: Protocol Buffers binary frames. This release switched all at once, an exception to the compatibility rule in [npm-publishing.md](npm-publishing.md): until both the extension and the server are updated, an extension on version 1 cannot connect to a server on version 2, and an extension on version 2 gets no requests from a server on version 1.
