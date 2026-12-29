# OpenAtelier browser backend client

Call `await connectBackend()` once at page startup, before reading routing state or logging any URL. It removes the launch fragment synchronously, exchanges the credential on the current loopback origin and negotiates one WebSocket. On refresh it uses the existing browser session. The returned connection exposes `backend`, `plugins`, `ended` and `close()`.

## Calls and recovery

Use `backend[methods.loadLayout]()` immediately after the handshake. The conversation service does not gate access to the layout. Read `methods.bootstrap` for the instance and workspace, and `methods.providers` for the provider snapshot. `methods.history` returns the native directory across workspaces. No prior lookup is needed to call a method.

Pass positional arguments to the typed backend, for example `backend[methods.send](agentId, text, { messageId })`. Use an array for the same direct call through `connection.plugins.invoke(methods.send, [agentId, text, { messageId }], pluginId)`. Native errors retain their names, messages and details. `undefined` is distinct from `null`.

Each observation has one reader. All business subscriptions use `oa:stream.open`. Watches preserve every snapshot and update in order. On a feed or store the reader acknowledges consumption and the service sends the latest snapshot. A store restores `pending` as a set and `error` as an error object. Error status is data, not an instruction to close the stream. Await `release()` when leaving a view; this settles local reads without waiting for a round trip. `catalog()` and `changes()` are the separate plugin-directory operations.

There is no per-request timer or stream count quota. Liveness probes stay on the loopback connection. Two consecutive silent probes end the transport. A lost connection aborts `ended` and rejects pending requests with `oa:error.disconnected` and `outcome: 'unknown'`. The client does not reconnect or replay writes by itself. Reopen observations from their last known position and check the document revision before retrying a save.

The top-level application opens a separate settings connection before activating installed modules. Its settings object belongs to the shell and never to a plugin. Calls require a current native click in the settings controls. Installation and removal require the confirmation surface. The server authenticates the connection independently and checks the reviewed revision. Disconnection never replays a write with a missing reply.
