# OpenAtelier loopback gateway

Call `await startGateway({ backend, serve })` with a trusted `Backend` and a handler for public GET and HEAD assets. The HTTP listener binds only to 127.0.0.1. Omit `port` to let the OS choose. Supply only trusted first-party assets. The asset handler must never expose local files outside its bundle or redirect the launch page.

## Authentication and scope

Deliver `issueLaunchUrl()` directly to the browser. Never log, persist or share the URL. Its fragment expires after 60 seconds and the client exchanges it once for an HttpOnly, SameSite=Strict session. The server expires a session after 12 hours or on shutdown. The public `origin` contains no credential. The listener checks the exact Host, Origin and session before a WebSocket upgrade. The first text frame must negotiate the public protocol. Other protocols and subprotocol headers are rejected.

All sessions on one gateway represent the same local user. The first ready bootstrap pins one instance and workspace for the gateway lifetime. Each peer must bootstrap and receive a matching create or get result before accessing that agent. The gateway checks the current summary before dispatch. The backend must enforce actual membership, creation identity and permission scope at execution. It also owns the validity of active native observations when the underlying service changes.

## Lifetime and limits

A connection accepts 64 concurrent one-shot calls. Excess calls fail with `oa:error.overflow`. Streams and their messages do not consume call slots. Ordinary and plugin requests share an ID space. Reuse an ID only after its result or stream end. Active duplicates close the connection. Closing a stream never cancels a conversation turn.

Only timeline observations use the 4 MiB overflow threshold. State feeds retain the latest complete snapshot. Duplex owners can inspect queued bytes. The socket closes when queued output including the next frame exceeds 64 MiB. Incoming messages are capped at 8 MiB.

Await `gateway.close()` before stopping the backend. It stops new work, closes connections and waits for releases. Calls already dispatched may still have effects. Verify outstanding writes before retrying.

Build the public protocol and browser client before running the package tests. Tests use random loopback ports and a fake backend.

After bootstrap, a peer can access the shared layout and its authorized conversation directory. Neither operation grants access to an agent. The gateway checks layout snapshots and verifies listed providers against its pinned selection.

## Plugins and local commands

Pass the canonical private data root and trusted official declarations at server startup. Web clients share the authenticated WebSocket for catalog changes, business calls and subscriptions. The local command channel publishes a private discovery file under `run/backend.json` and accepts one authenticated request over its Unix socket. The local owner can use this channel to change installation, enablement, grants and preferences. Never disclose the discovery file or tokens.

Browser plugin calls and opens carry `pluginId` so the gateway can release the correct subscriptions and duplex ports before revocation completes. This label is not a credential or a security boundary. Browser plugins share the authenticated page and must be trusted. The gateway checks active grants and dependencies against its own records. A feed sends one complete snapshot at a time. The client sends `oa:stream.ack` when the reader takes it; subsequent changes collapse to the newest state. Closing or failing a feed never waits for an acknowledgement.

A credentialed same-origin script request can fetch the exact approved frontend module by its active digest. Disabled, unknown and uninstalled modules are unavailable. Frontend modules execute with the user's trust in the same page. Backend modules reach the same API router through their own supervised process connection, with their grants and active dependencies checked on each invocation. No plugin gets the private command channel credentials.

The package's integration tests verify input and output validation, shared CLI and browser handler state, lifecycle observations, cancellation, crash recovery and scoped cross-plugin calls. The [manager](../../backend-core/plugin-manager/README.md) owns approvals and the [runtime](../plugin-runtime/README.md) owns process lifetime.

## Settings host

The local CLI and the top-level settings host may request lifecycle changes. Ordinary browser calls and managed modules cannot obtain these privileges through their plugin clients. A document navigation under the existing session cookie path receives a single-use grant for that session. No grant is issued for ordinary HTTP reads, subframes or prefetches. The browser consumes it before loading installed code. A dedicated connection rotates the grant after admission. Initial and reconnect grants expire after 30 seconds, and none outlives its application session. Leaving the page retires its connection.

Every settings change carries the revision reviewed by the user. The manager compares it inside the same serialized operation as the write. Installation checks the exact current package digest and permissions again. The settings channel never accepts business commands or a caller-supplied trust flag. Frontend code runs in the application page and must still be trusted.

Only an authenticated settings connection can inspect a browser-selected package. The preview returns its manifest and digest. No browser-selected filename is passed to a filesystem operation. Installation sends the reviewed in-memory files again along with the approval. Ordinary plugin calls and the local CLI retain their original wire schemas.
