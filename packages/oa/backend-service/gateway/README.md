# OpenAtelier loopback gateway

Call `await startGateway({ backend, serve })` with a trusted `Backend` and a handler for public GET and HEAD assets. The HTTP listener binds only to 127.0.0.1. Omit `port` to let the OS choose. Supply only trusted first-party assets. The asset handler must never expose local files outside its bundle or redirect the launch page.

## Authentication and scope

Deliver `issueLaunchUrl()` directly to the browser. Never log, persist or share the URL. Its fragment expires after 60 seconds and the client exchanges it once for an HttpOnly, SameSite=Strict session. The server expires a session after 12 hours or on shutdown. The public `origin` contains no credential. The listener checks the exact Host, Origin and session before a WebSocket upgrade. The first text frame must negotiate the public protocol. Other protocols and subprotocol headers are rejected.

All sessions on one gateway represent the same local user. The first ready bootstrap pins one instance and workspace for the gateway lifetime. Each peer must bootstrap and receive a matching create or get result before accessing that agent. The gateway checks the current summary before dispatch. The backend must enforce actual membership, creation identity and permission scope at execution. It also owns the validity of active native observations when the underlying service changes.

## Lifetime and limits

A connection permits 64 concurrent calls and 32 observations independently. An observation occupies its slot until release completes. Excess calls receive a failed result and excess observations receive a stream end, both with `oa:error.overflow`. Neither is dispatched. Existing work and close requests continue normally. Reusing an ID is a protocol violation. Each attempt consumes an ID, including a refusal at a concurrency limit. After 65,536 IDs, new calls and opens return overflow until reconnection. Closing an observation never cancels a turn. An observation exceeding 4 MiB of queued wire data ends with an overflow error. The socket closes if total output would exceed 32 MiB. Incoming messages are capped at 8 MiB.

Await `gateway.close()` before stopping the backend. It stops new work, closes connections and waits for releases. Calls already dispatched may still have effects. Verify outstanding writes before retrying.

Build the public protocol and browser client before running the package tests. Tests use random loopback ports and a fake backend.

The ready workspace grants access to its saved layout and authorized conversation directory. Neither operation grants access to an agent. The gateway checks the scope of saves and returned snapshots, and verifies listed providers against its pinned selection.
