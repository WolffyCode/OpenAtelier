# OpenAtelier browser backend client

Call `await connectBackend()` once at page startup, before reading routing state or logging any URL. It removes the launch fragment synchronously, exchanges the credential on the current loopback origin and negotiates one WebSocket. On refresh it uses the existing browser session. The returned connection exposes `backend`, `plugins`, `files`, `ended` and `close()`.

## Calls and recovery

The conversation service does not gate access to the layout. Read `methods.bootstrap` for the instance and workspace, and `methods.providers` for the provider snapshot. `methods.history` returns the native directory across workspaces. No prior lookup is needed to call a method.

Pass positional arguments to the typed backend, for example `backend[methods.send](agentId, text, { messageId })`. Use an array for the same direct call through `connection.plugins.invoke(methods.send, [agentId, text, { messageId }], pluginId)`. Native errors retain their names, messages and details. `undefined` is distinct from `null`.

Each observation has one reader. All business subscriptions use `oa:stream.open`. Watches preserve every snapshot and update in order. On a feed or store the reader acknowledges consumption and the service sends the latest snapshot. A store restores `pending` as a set and `error` as an error object. Error status is data, not an instruction to close the stream. Await `release()` when leaving a view; this settles local reads without waiting for a round trip. `catalog()` and `changes()` are the separate plugin-directory operations.

There is no per-request timer or stream count quota. Liveness probes stay on the loopback connection. Two consecutive silent probes end the transport. A lost connection aborts `ended` and rejects pending requests with `oa:error.disconnected` and `outcome: 'unknown'`. The transport does not reconnect or replay writes by itself. Reopen conversation observations from their last known position.

The top-level application opens a separate settings connection before activating installed modules. Its settings object belongs to the shell and never to a plugin. Calls require a current native click in the settings controls. Installation and removal require the confirmation surface. The server authenticates the connection independently and checks the reviewed revision. Disconnection never replays a write with a missing reply.

## Files

`files.upload(file, signal)` returns the result of the native `uploadFile`, whose `error` field is part of it. A file whose type the browser does not know is sent with the type of its image extension, otherwise as `application/octet-stream`. `files.read(agentId, path, signal)` returns the result of `readFile` for a file in the folder of that conversation, an upload or a picture; the backend refuses any other and every place with credentials. Both are for the page itself: check beforehand that the user picked the file, or that the conversation refers to the image. A file over 50 MiB fails with `oa:error.overflow` without being sent. A transfer interrupted by a lost connection has an unknown outcome.

## Shared preferences

`PreferenceRecords` works like `LayoutRecords` below, on `methods.readPreferences` and `methods.editPreferences`. Pass one `PreferenceEdit` per user action.

## Shared layout

Keep one `LayoutRecords(display, report)` instance per page. Await `resume(connection.backend)` for the first complete snapshot. The display callback receives the shared revision and records with local edits applied. It also runs on local edits and rollbacks. Pass only user actions to `edit(edits)`. Window-local navigation and the separate `methods.lastView` operation do not enter this queue.

Call `suspend()` when a socket ends or the page closes. Edits remain available offline after the first snapshot. The first send captures the latest shared revision as `baseRevision`. A retry keeps the original page ID, sequence, base revision and edits together. Later edits form a separate batch. A receipt settles the write, but its edits remain visible until a snapshot reaches the saved revision.

`dirty` includes unconfirmed edits. `save()` flushes without the 100 ms wait, retries a storage failure, and rejects on interruption or rejection. Invalid or oversized batches roll back independently. If the backend has forgotten the receipt and cannot rule out a duplicate, `oa:error.receipt-expired` removes that preview, rejects the waiting save and asks the user to verify the outcome. Later edits keep the same page ID and advance the sequence. Handle the initial subscription failure through `resume()` and later failures through `report`.
