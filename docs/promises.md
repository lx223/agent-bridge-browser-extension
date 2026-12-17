# Promise ledger

This file is the single list of what Agent Browser Bridge is for, what it promises its users, and what those promises rely on. Agents and people change the code; this list is how anyone can tell whether a change kept the product true to what it was meant to be.

It has three layers:

- **Intents** say why the product exists. They belong to the project owner. Only the owner adds, changes or removes one.
- **Promises** say what users can rely on. Each serves an intent, lists the assumptions it depends on, and points at the evidence that checks it.
- **Assumptions** are facts the promises depend on but that nothing enforces by itself, such as a timing constant or a rule about how a contract may change. Each pins the code it depends on, so a change to that code is noticed.

`promises/promises.test.ts` checks this file on every test run: every evidence and pin reference must point at a file that exists and contains the named test, spec property or code; every promise must serve a listed intent and use listed assumptions; and every promise marked `checked` or `partly checked` must have evidence. A reference is written `path#text`. For a `.tla` file, the text names a spec property; for any other file, the text must appear in it verbatim, such as a test's name or a line of code.

Statuses:

- **checked**: the evidence covers the promise.
- **partly checked**: the evidence covers part of it; the note says which part is not.
- **unchecked**: nothing checks it yet.
- **known gap**: the evidence shows the promise does not always hold; the gap says when, and links to the details.

How to use the ledger when changing the code is in `AGENTS.md`, and every pull request lists the promises it touches; see `.github/pull_request_template.md`.

## Intents

These were drafted from the README and the docs, and the owner confirms or edits them.

### I1. Let any agent the user chooses work in the user's real browser, with their tabs, profiles and signed-in sessions.

### I2. Keep the user in control of what the agent does: nothing happens twice, nothing happens without a clear answer, and the user confirms risky actions.

### I3. Keep long-running agent sessions and browsers working through updates, restarts and dropped connections, without the user restarting anything.

### I4. Let the user talk to the agent from the browser instead of switching back to the agent's window.

### I5. Let several agents, browsers and profiles share one bridge without mixing them up.

### I6. Keep the user's browser data on their computer, except what their chosen agent receives; analytics are anonymous and can be turned off.

## Promises

### P1. A browser action that changes something runs at most once per agent call, across reconnects, extension updates, host changes and server restarts.

- Serves: I2, I3
- Assumes: A1, A4
- Status: checked
- Evidence:
  - `spec/BridgeCalls.tla#AtMostOneSideEffect`
  - `packages/server/src/bridge.test.ts#does not repeat an action that a reload cut off, and says it may have happened`
  - `packages/server/src/launcher.test.ts#answers a tool call it cut off with an error and repeats other requests`
  - `packages/protocol/src/readOnly.test.ts#never change, so servers and extensions of different versions agree on which calls are safe to repeat`

### P2. When a call is cut off, the agent is told it may or may not have taken effect, never given a plain error for a call that changed something.

- Serves: I2
- Assumes: A1
- Status: checked
- Evidence:
  - `spec/BridgeCalls.tla#PlainErrorMeansNoSideEffect`
  - `packages/server/src/bridge.test.ts#does not repeat an action that a reload cut off, and says it may have happened`
  - `e2e/resilience/serverRestart.test.ts#tells the agent that a tool it cut off may or may not have finished`

### P3. Every agent call gets an answer.

- Serves: I2, I3
- Assumes: A1
- Status: checked
- Evidence:
  - `spec/BridgeCalls.tla#EveryCallIsAnswered`
  - `packages/server/src/bridge.test.ts#times out unanswered requests`
  - `packages/server/src/launcher.test.ts#answers requests the old server dropped while draining`

### P4. A read-only call that a dropped connection cut off is sent again once the browser is back, up to three attempts in all.

- Serves: I3
- Assumes: A1
- Status: checked
- Evidence:
  - `packages/server/src/bridge.test.ts#repeats a read-only call that a reload cut off`
  - `packages/server/src/bridge.test.ts#repeats a read-only call through a relay whose host exited`
  - `packages/server/src/bridge.ts#const MAX_ATTEMPTS = 3;`

### P5. While a browser reconnects, because the extension is updating, the bridge changes host or the connection dropped briefly, calls wait for it instead of failing with "not connected".

- Serves: I3
- Assumes: A2
- Status: known gap
- Gap: the server that takes over hosting during a handover does not wait for the browsers its old host had, so its calls fail straight away until the browser reconnects. See finding 2 in `docs/formal-model.md`.
- Evidence:
  - `spec/BridgeHosting.tla#BrowserNeverSilentlyLost`
  - `packages/server/src/bridge.test.ts#holds a call while the extension reloads for an update and sends it once it is back`
  - `packages/server/src/bridge.test.ts#lets relayed sessions wait for the reload too`
  - `packages/server/src/bridge.test.ts#waits for browsers to connect when it took over from a server that stopped`

### P6. The newest running server that can hand over ends up hosting the bridge.

- Serves: I3
- Assumes: A2
- Status: checked
- Evidence:
  - `spec/BridgeHosting.tla#EventuallyNewestHosts`
  - `packages/server/src/bridge.test.ts#hands hosting over and keeps both sessions working`
  - `packages/server/src/bridge.test.ts#moves other relayed sessions to the new host`

### P7. Other agent sessions keep working when the session hosting the bridge ends.

- Serves: I3, I5
- Assumes: A2
- Status: checked
- Evidence:
  - `packages/server/src/bridge.test.ts#promotes a relay to host when the host exits`
  - `e2e/connection/sessions.test.ts#keeps serving the other sessions when the session hosting the bridge ends`

### P8. The extension and the server install updates without the user restarting the browser or the agent.

- Serves: I3
- Assumes: A4
- Status: partly checked
- Note: extensions before 0.4.0 cannot reload themselves; the server asks the user to restart the browser instead, which nothing here checks.
- Evidence:
  - `packages/extension/src/background/update.test.ts#waits for requests in flight to finish`
  - `packages/server/src/launcher.test.ts#switches to a newer published version without the client reconnecting`
  - `packages/server/src/launcher.test.ts#lets the old server finish requests already in flight`

### P9. An extension ends up connected whenever a running server speaks its protocol.

- Serves: I1, I3
- Assumes: A3
- Status: checked
- Evidence:
  - `spec/BridgeHosting.tla#EventuallyServed`

### P10. An extension update keeps the browser chat and the undo snapshot of the last applied tab plan.

- Serves: I3, I4
- Assumes: A4
- Status: checked
- Evidence:
  - `packages/extension/src/background/carryOver.test.ts#keeps the chat and the plan undo snapshot across an update`
  - `packages/extension/src/background/carryOver.test.ts#does not overwrite state written since the reload`

### P11. A message the user sends in the chat is handed to the agent until the agent confirms it read it, so a cancelled call does not lose it.

- Serves: I4
- Assumes: A5
- Status: checked
- Evidence:
  - `packages/extension/src/background/chat.test.ts#hands messages over again until the agent confirms it read them`
  - `packages/server/src/chat.test.ts#keeps waiting in short rounds and passes back the last message it read`

### P12. The user's chat messages go only to the agent session the conversation belongs to.

- Serves: I4, I5
- Assumes: A5
- Status: partly checked
- Note: checked for agents that pass `agentSessionId`. For older agents that do not, a conversation moves to the next session of the same agent in the same folder, which is a documented best guess.
- Evidence:
  - `packages/extension/src/background/chat.test.ts#gives agents sharing one server session their own conversations`
  - `packages/extension/src/background/chat.test.ts#is never taken over by a session that gives no id`
  - `packages/server/src/chat.test.ts#keeps a separate conversation and cursor for each agent sharing the server`

### P13. Ending the chat in the panel tells the waiting agent to stop using the chat.

- Serves: I2, I4
- Assumes: A5
- Status: checked
- Evidence:
  - `e2e/chat/chat.test.ts#lets the user end the chat and tells the waiting agent to stop`
  - `packages/server/src/chat.test.ts#tells the agent to stop once the user ends the chat`

### P14. Chat calls return within a minute by default, so MCP clients that stop calls after 60 seconds do not cut them off.

- Serves: I4
- Assumes: A5
- Status: checked
- Evidence:
  - `packages/server/src/chat.test.ts#waits under a minute by default, so clients that stop calls after 60 seconds do not time out`

### P15. Only the user's own click on the confirm button lets the agent go ahead after asking in the page; the web page cannot confirm or read the answer.

- Serves: I2
- Status: partly checked
- Note: the check that only clicks the browser marks as the user's own (`event.isTrusted`) count has no test.
- Evidence:
  - `packages/extension/src/background/ask.test.ts#shows the popover in an isolated world and reads the answer from that same world`
  - `e2e/ask/ask.test.ts#keeps the answer away from the page and removes the question when nobody answers in time`

### P16. Asking the user in the page always ends in an answer: confirmed, cancelled, navigated, tab closed, timed out or expired.

- Serves: I2
- Status: checked
- Evidence:
  - `e2e/ask/ask.test.ts#shows the question in the tab and returns confirmed when the user clicks the confirm button`
  - `packages/extension/src/background/ask.test.ts#reports navigated when the question disappears from an open tab`
  - `packages/extension/src/background/ask.test.ts#reports tabClosed when the tab goes away`
  - `packages/extension/src/background/ask.test.ts#answers expired for a question it does not know, such as after a restart`

### P17. A call is never sent to a different browser instance than the one it names or the session last used.

- Serves: I5
- Status: partly checked
- Note: that calls fail, rather than move to another instance, when the session's last instance disconnects has no test.
- Evidence:
  - `e2e/connection/profiles.test.ts#opens and lists tabs in the profile it is given, and stays on it`
  - `packages/server/src/bridge.test.ts#asks for an instance when several could answer`
  - `packages/server/src/bridge.test.ts#routes to the named instance`

### P18. Only the extension and local agent sessions can connect to the bridge; web pages cannot.

- Serves: I6
- Status: checked
- Evidence:
  - `packages/server/src/bridge.test.ts#rejects web page origins`
  - `packages/server/src/bridge.test.ts#rejects relay connections that carry a web origin`
  - `packages/server/src/bridge.test.ts#pins to a specific extension id when configured`

### P19. Usage analytics never include tab titles, URLs, page content, chat text or tool parameters, and stop when the user turns them off.

- Serves: I6
- Status: partly checked
- Note: turning analytics off and the fixed list of page events are tested; that tool-call events leave out titles, URLs, chat text and parameters is not.
- Evidence:
  - `packages/extension/src/background/analytics.test.ts#sends nothing after the user opts out`
  - `packages/extension/src/background/analytics.test.ts#accepts only known page events`

## Assumptions

### A1. A released method's `readOnly` flag never changes, and a released method is never removed.

Servers and extensions of different versions decide what to retry from their own copy of `toolDefinitions`. If a flag changes, some mix of versions repeats a call that changes something; see finding 1 in `docs/formal-model.md`. To change what a method does, add a method under a new name.

- Status: checked
- Evidence:
  - `packages/protocol/src/readOnly.test.ts#never change, so servers and extensions of different versions agree on which calls are safe to repeat`
  - `spec/BridgeCalls.tla#AtMostOneSideEffect`

### A2. During a handover, the newer server binds the port before any other server retries.

Handover only settles because the newer server binds the port as soon as it gets the `handover` message, while a relay whose host left retries within 300 milliseconds and the old host rejoins only after 500 milliseconds. Without this ordering a handover can repeat forever; see finding 3 in `docs/formal-model.md`. Keep the rejoin delay above the relay retry delay.

- Status: unchecked
- Pinned:
  - `packages/server/src/bridge.ts#const REJOIN_AFTER_HANDOVER_MS = 500;`
  - `packages/server/src/bridge.ts#this.scheduleEstablish(Math.random() * 300);`
  - `packages/server/src/bridge.ts#const HANDOVER_WAIT_MS = 5_000;`

### A3. The bridge protocol version does not change until there is a plan for servers and extensions that speak different versions.

A host rejects an extension that speaks another protocol version, and handover depends on the server version only, so a protocol change can lock an extension out; see finding 4 in `docs/formal-model.md`.

- Status: unchecked
- Pinned:
  - `packages/protocol/src/constants.ts#export const PROTOCOL_VERSION = 1;`

### A4. An extension update waits for calls in flight, for at most a minute, before it reloads.

A call still running after a minute is cut off by the reload.

- Status: checked
- Evidence:
  - `packages/extension/src/background/update.test.ts#reloads anyway when a request never finishes`
- Pinned:
  - `packages/extension/src/background/update.ts#export const MAX_UPDATE_WAIT_MS = 60_000;`

### A5. Many MCP clients stop a tool call after about 60 seconds unless the server reports progress, and some, such as Claude Desktop, then restart the server.

This is how agents' clients behave, not something the bridge controls. The chat waits less than a minute by default because of it.

- Status: unchecked
- Pinned:
  - `packages/server/src/chat.ts#export const DEFAULT_CHAT_WAIT_SECONDS = 50;`
