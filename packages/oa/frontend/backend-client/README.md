# OpenAtelier browser backend client

Call `await connectBackend()` once at page startup, before reading routing state or logging any URL. It removes the launch fragment synchronously, exchanges the credential on the current loopback origin and negotiates one WebSocket. On refresh it uses the existing browser session. The returned connection exposes only `backend`, `ended` and `close()`.

## Calls and recovery

Call `backend[methods.bootstrap]()` first. Wait for a ready summary and verify the instance before restoring an agent with `backend[methods.get]({ agentId })`. A successful creation also establishes access for this connection. Use the public method constants and preserve native receipts. Cancellation returns void and does not establish the final turn status.

Each observation has one reader. Await `watch.release()` when leaving it. This settles local reads and sends a close request without waiting for a server round trip. A queue exceeding 256 items or 4 MiB ends with `oa:error.overflow`. Reopen with a verified cursor and fetch the missing window.

The connection aborts `ended` on loss, explicit close or a call exceeding 60 seconds. A write awaiting its receipt fails with `oa:error.unconfirmed`. The client never reconnects or replays writes by itself. On recovery, open a new connection, check the instance and agent, and reconcile outstanding IDs before any new submission.

The package contains no views. Run the package tests after building the public protocol. The gateway tests exercise the built client over real loopback connections.

After bootstrap, use `methods.loadLayout` to read the current revision. A save can lose its receipt. Compare the current document and revision before retrying. Selecting an item returned by `methods.history` still requires `methods.get` on this connection.

Use `connection.plugins` after the browser handshake. Call `catalog()` for a single snapshot or consume `changes()` for the initial snapshot and all subsequent revisions. Use `invoke(id, input)` or `subscribe(id, input)` with the active catalog's declared API. Stop iterating or call `release()` when leaving a view. On disconnect the application must establish a new connection and recreate observations.

The top-level application opens a separate settings connection before activating installed modules. Its settings object belongs to the shell and never to a plugin. Calls require a current native click in the settings controls. Installation and removal require the confirmation surface. The server authenticates the connection independently and checks the reviewed revision. Disconnection never replays a write with a missing reply.
