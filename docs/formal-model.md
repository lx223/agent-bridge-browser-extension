# Formal model of the bridge

The bridge is a small distributed system. Several MCP servers of different versions share one port, the newest takes over hosting, extensions reload themselves to update, and calls are retried when a connection drops. Unit and end-to-end tests check the code. The TLA+ specs in `spec/` check the design behind it: they describe what each part may do, and the TLC model checker tries every order of events and every mix of versions in a small configuration.

Run them with:

```bash
npm run check:spec
```

The script needs Java 11 or later. It downloads the TLA+ tools (`tla2tools.jar`) into `spec/.tla/` on first use, runs every configuration, and fails if any result differs from the expected one listed in `spec/check.sh`. Some configurations are expected to fail: they record a known problem, and the counterexample TLC prints is the sequence of events that causes it.

[promises.md](promises.md) lists which promises each spec property checks, and records findings 1, 3 and 4 below as its assumptions A1, A2 and A3.

The specs do not run the TypeScript. A model can be right while the code differs from it, so each finding below should also get a test against the real code before it is fixed.

## What is modelled

### `spec/BridgeCalls.tla`: one call, end to end

An agent call goes from a relaying server to the hosting server and on to the extension. TLC chooses the relay's, the host's and the extension's versions (`old` or `new`), and lets these happen at any point:

| Model action | Code |
| --- | --- |
| `RelaySend`, `RelayReceive` | `ExtensionBridge.request()` and `send()` on a relay, `packages/server/src/bridge.ts` |
| `HostSend`, `HostReceive` | `ExtensionBridge.request()` and `attempt()` on the host, called for relayed requests from `attachRelay()` |
| `ExtensionReceive`, `ExtensionExecute` | `BridgeClient.handle()`, `packages/extension/src/background/bridgeClient.ts` |
| `ExtensionDisconnect` | The extension's connection closes without an update, for example a network error or a replaced connection |
| `ExtensionUpdate` | The service worker reloads to install an update once requests have finished (`update.ts`), possibly coming back as a newer version |
| `HostGoesAway`, `NewHost` | The hosting server exits or hands over, and another server of any version hosts next |
| `HostLosesExtension` and the retry branch of `HostGoesAway` | The retry rule in `request()`: a call that lost its connection is sent again, up to three attempts, only if `isRetryable(method)` says it is read-only |

`ReadOnlyInOld` and `ReadOnlyInNew` say whether the method is read-only in each version, as `toolDefinitions[method].readOnly` does in `packages/protocol/src/tools.ts`.

Properties:

- `AtMostOneSideEffect`: a call whose method changes something runs at most once.
- `OkMeansExecuted`: the agent only gets a success when the browser ran the call.
- `PlainErrorMeansNoSideEffect`: a call that fails with a plain error, rather than the "may or may not have taken effect" error, changed nothing.
- `EveryCallIsAnswered`: every call eventually gets an answer.

### `spec/BridgeHosting.tla`: hosting, handover and reconnecting

Three servers, each `1` or `2`, start, establish, host, relay, hand over and exit. One extension connects to whichever server is listening on the port.

| Model action | Code |
| --- | --- |
| `Establish` | `establish()`: listen on the port, or relay through whoever listens |
| `HandOver` | `considerHandover()` and the start of `handOver()`: stop listening and send `handover` |
| `TakeOver` | `takeOver()` on the relay that got `handover` |
| `FinishHandover` | The end of `handOver()`: close every extension and relay connection and rejoin |
| `Exit` | The server process ends |
| `ExtensionConnect` | The extension connects and says `hello`; the host closes it with code `4001` if the protocol versions differ |
| `ExtensionDisconnect` | The extension's connection closes, for example to install an update |
| `grace` | The `expected` map: a server waits for a browser to come back instead of failing with "not connected" |

Constants:

- `HandoverSince`: the first version that hands over. Older servers keep hosting until they exit.
- `ProtocolTwoSince`: the first version that speaks bridge protocol 2. A value above every version means the protocol never changes, as today.
- `GraceOnTakeOver`: whether the server that takes over waits for the browsers its old host had.
- `TimelyHandover`: an assumption about timing, explained under finding 3.

Properties:

- `OneListener`: only a live host listens on the port.
- `BrowserNeverSilentlyLost`: a server that could reach the browser either still can after any step, or waits for it to come back.
- `EventuallyNewestHosts`: the newest live server ends up hosting, unless the host is too old to hand over.
- `EventuallyServed`: if any live server speaks the extension's protocol, the extension ends up connected.

## Results

| Configuration | What it checks | Result |
| --- | --- | --- |
| `BridgeCalls-ReadOnlyUnchanged` | A read-only method stays read-only in every version | Holds |
| `BridgeCalls-MutatingUnchanged` | A method that changes something stays that way in every version | Holds |
| `BridgeCalls-BecameMutating` | A read-only method starts changing something in a newer version | Fails, finding 1 |
| `BridgeCalls-BecameReadOnly` | A method that changes something becomes read-only in a newer version | Fails, finding 1 |
| `BridgeHosting-Today` | Handover as the code does it now | Fails, finding 2 |
| `BridgeHosting-GraceOnTakeOver` | Handover with the fix for finding 2 | Holds |
| `BridgeHosting-UntimedHandover` | Handover without the timing assumption | Fails, finding 3 |
| `BridgeHosting-ProtocolBumpOldExtension` | Protocol 2 ships, an extension still speaks protocol 1 | Fails, finding 4 |
| `BridgeHosting-ProtocolBumpOldHost` | Protocol 2 ships, the host is too old to hand over | Fails, finding 4 |

With the read-only flags unchanged, TLC checks every order of drops, reloads, host changes and version mixes, up to three dropped connections, and finds no call that runs twice and no call left unanswered.

## Findings

### 1. Never change whether an existing method is read-only

Each server decides whether to retry with its own copy of `toolDefinitions`, while the extension that runs the call decides what it does. If a method's `readOnly` flag changes between versions, some mix of versions retries a call that changes something:

- If a read-only method later changes something, an older host retries it on a newer extension.
- If a method that changes something is later marked read-only, a newer host retries it on an older extension.

TLC's counterexample for both has ten states. The extension runs the call, its connection drops before the answer reaches the host, it reconnects, the host sends the call again, and the extension runs it a second time. Hosts often run an older version than the extension, because agent sessions last for days while the extension updates itself within minutes. An extension before 0.4.0, or a Safari extension waiting on the Mac App Store, can be older than the host.

No released version has changed a flag; every `readOnly` value in the history of `tools.ts` was set when its method was added. To keep it that way, treat `readOnly` as fixed once a method has shipped, and add a method under a new name when its behaviour changes. `packages/protocol/src/readOnly.test.ts` enforces this against a checked-in list of released flags.

### 2. The server that takes over does not wait for the browser

When a host hands over, it stops listening but keeps its extension connections open until its own requests have finished, which can take up to the request timeout (30 seconds by default). The relay that takes over clears the browsers it saw through the old host in `takeOver()`, and the close handler of its old upstream connection returns early because `upstream` is already cleared, so it records no grace period for them. TLC's counterexample:

1. Server `a` hosts with the extension connected; server `b`, a newer version, relays through it.
2. `a` hands over to `b` and stops listening.
3. `b` takes over. The extension is still connected to `a`, and `b` is not waiting for it.

Until `a` closes the connection and the extension reconnects, calls from `b`'s agent fail with "not connected" straight away, as do calls from any agent session that joins `b` in that time.

`BridgeHosting-GraceOnTakeOver` models the fix: in `takeOver()`, call `expect()` for each of the old host's browsers before clearing `upstreamBrowsers`, as the relay's close handler does when a host exits. With that change, every property holds. The model has no clocks, so it cannot check the length of the wait: it has to cover the old host's handover wait (`HANDOVER_WAIT_MS`, 5 seconds) plus the time its requests take to finish, which is longer than the current `HOST_CHANGE_GRACE_MS` of 10 seconds when a long call such as `chat.receive` is in flight.

### 3. Handover converges only because of its timing

Without timing, a handover can repeat forever. The old host gives up the port, and before the newer server binds it, either the old host finishes its handover and rebinds the port first, or a third, older server binds it during the gap. The newer server is back to relaying, and the cycle repeats. `BridgeHosting-UntimedHandover` shows the loop.

The code relies on timing to prevent this. The newer server binds the port as soon as the `handover` message arrives, the old host waits up to `HANDOVER_WAIT_MS` (5 seconds) for it to do so, a relay whose host went away retries within 300 milliseconds, and the old host rejoins only after `REJOIN_AFTER_HANDOVER_MS` (500 milliseconds). `TimelyHandover` states that assumption: the newer server binds the port before any other server's retry. With it, the newest capable server always ends up hosting.

Nothing needs to change today. Keep `REJOIN_AFTER_HANDOVER_MS` above the 300 millisecond relay retry, and keep these constants in mind when changing them.

### 4. A protocol change can lock an extension out

`PROTOCOL_VERSION` has never changed. If it ever does, the host rejects an extension that speaks a different version, but handover is decided by the server version alone. TLC finds two ways an extension never connects even though a live server speaks its protocol:

- **An older extension behind a newer host.** A server that speaks protocol 2 hosts, an extension still speaks protocol 1, and an older server that speaks protocol 1 is relaying. That server can never host while the newer one is alive.
- **A newer extension behind an old host.** A server too old to hand over hosts with protocol 1, the extension has updated to protocol 2, and a newer server that speaks protocol 2 relays through the old host until that agent session ends.

Before changing the protocol, decide how to handle these: for example, accept both versions for a release, or make a host hand over to a relay that speaks a protocol an extension needs.

## What the model leaves out

- Time. Grace periods, request timeouts and retry delays are not modelled, only the order of events. Finding 3 states the one timing assumption the design depends on.
- The extension update waits for requests to finish before reloading. In the code it gives up after `MAX_UPDATE_WAIT_MS` (a minute) and reloads anyway, which can cut off a call that is still running.
- One extension instance and one method at a time. Routing between several browsers and instances, `replaceSameInstance()`, and the launcher's worker replacement are not modelled.
- The browser chat's carry-over and cursor across extension updates.

## Keeping the model current

Update the specs when changing how the bridge retries, hands over, waits for browsers or checks versions, and run `npm run check:spec`. When a finding is fixed in the code, change the configuration that models today's behaviour to match, and move it to `expected_to_hold` in `spec/check.sh`.
