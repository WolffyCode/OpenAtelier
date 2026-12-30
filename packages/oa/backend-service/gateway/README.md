# OpenAtelier loopback gateway

Call `await startGateway({ backend, files, serve })` with a trusted backend, its file transfers and a handler for public GET and HEAD assets. The HTTP listener binds only to 127.0.0.1. With `dataRoot`, the gateway remembers the loopback port in a private `login.json` and requests it again. The OS chooses a port on first use or if that port is busy. An explicit `port` overrides this choice. Supply only trusted first-party assets. The asset handler must never expose local files outside its bundle or redirect the launch page.

## Authentication and scope

Deliver `issueLaunchUrl()` directly to the browser. Never log, persist or share the URL. Its fragment expires after 60 seconds and the client exchanges it once for an HttpOnly, SameSite=Strict session. The gateway renews connected sessions every minute. A session expires after twelve hours with no connected page. With a private `dataRoot`, the gateway stores only the port, SHA-256 session digests and expiry times in `login.json` (0600). `resumeLogin` tells whether this start still continues the same application. The gateway asks before listening and again once it has the port, because another program could have used the port, and received a session from an open page, while the gateway was down. If either answer is no, which is the default, all old sessions are discarded. Changing the port also invalidates them. Launch tickets and document management grants never survive a gateway restart. An unsafe or invalid file is ignored. If discarding old sessions can't be written, the gateway removes the file; if that fails too, it doesn't start. Any other write failure leaves this run in memory only. The public `origin` contains no credential. The listener checks the exact Host, Origin and session before a WebSocket upgrade. The first text frame must negotiate the public protocol. Other protocols and subprotocol headers are rejected.

All sessions represent the same local user. A page can read and save its layout immediately after authentication. Plugins cannot use the layout operations. No route requires a prior bootstrap, provider lookup or agent lookup. Conversation directory results include other workspaces without filtering.

## Dispatch

The capability table binds the typed backend and any domain `Binding` entries once. Each domain entry supplies `kind`, `api` and one `handle` function. The registry rejects duplicate IDs. Only rows with a plugin declaration appear in the business catalog; plugin management has its own admission flow. The local command channel accepts only APIs declaring a command.

After admission, every public route uses `Access.dispatch`. Direct operations take native positional arguments; the options slot and maximum argument count come from the row. Object-based operations use declared schemas. The handler never receives caller credentials. Unknown IDs, incorrect operation kinds and invalid arguments fail only the affected operation. All business subscriptions, including user-defined ones, use `oa:stream.open`. The gateway answers `oa:ping` locally with `oa:pong`.

## File transfers

Bytes travel over HTTP at `/files` below the socket path. A window asks for a ticket with `methods.grantFile` and sends it in the `x-oa-ticket` header. A ticket is good for one transfer within a minute, only with the login, from the page's own origin and while that window is connected. It selects the window's connection to Paseo. Plugins cannot ask for one through their client.

`POST` takes `name` and a nonempty `type` in the query and the raw bytes as body, with their length announced. More than 50 MiB is refused before the body is read. The answer is the native result as JSON. `GET` takes `agent`, the ID of a conversation, and `path`. The backend core decides whether that conversation may read the file. The bytes come as an attachment, everything else about the file in `x-oa-file`. A native failure answers 502 with the error's own fields. When the window goes, its transfers stop, and an incomplete upload never reaches Paseo.

## Lifetime and limits

Ordinary and plugin requests share an ID space. Reuse an ID only after its result or stream end. Active duplicates close the connection. Closing a stream never cancels a conversation turn.

Watches forward every native snapshot and update in order. State feeds and stores retain the latest complete snapshot. Duplex owners can inspect queued bytes. The socket closes when queued output including the next frame exceeds 64 MiB. There is no per-watch byte limit or call-count quota.

Await `gateway.close()` before stopping the backend. It stops new work, closes connections and waits for releases. Calls already dispatched may still have effects. Verify outstanding writes before retrying.

Build the public protocol and browser client before running the package tests. Tests use random loopback ports and a fake backend.

## Plugins and local commands

Pass the canonical private data root and trusted official declarations at server startup. Web clients share the authenticated WebSocket for catalog changes, business calls and subscriptions. The local command channel publishes a private discovery file under `run/backend.json` and accepts one authenticated request over its Unix socket. The local owner can use this channel to change installation, enablement, grants and preferences. Never disclose the discovery file or tokens.

Browser plugin calls and opens carry `pluginId` so the gateway can release the correct subscriptions and duplex ports before revocation completes. This label is not a credential or a security boundary. Browser plugins share the authenticated page and must be trusted. The gateway checks active grants and dependencies against its own records. A feed sends one complete snapshot at a time. The client sends `oa:stream.ack` when the reader takes it; subsequent changes collapse to the newest state. Closing or failing a feed never waits for an acknowledgement.

A credentialed same-origin script request can fetch the exact approved frontend module by its active digest. Disabled, unknown and uninstalled modules are unavailable. Frontend modules execute with the user's trust in the same page. Backend modules reach the same API router through their own supervised process connection, with their grants and active dependencies checked on each invocation. No plugin gets the private command channel credentials.

The package's integration tests verify input and output validation, shared CLI and browser handler state, lifecycle observations, cancellation, crash recovery and scoped cross-plugin calls. The [manager](../../backend-core/plugin-manager/README.md) owns approvals and the [runtime](../plugin-runtime/README.md) owns process lifetime.

## Settings host

The local CLI and the top-level settings host may request lifecycle changes. Ordinary browser calls and managed modules cannot obtain these privileges through their plugin clients. A document navigation under the existing session cookie path receives a single-use grant for that session. No grant is issued for ordinary HTTP reads, subframes or prefetches. The browser consumes it before loading installed code. A dedicated connection rotates the grant after admission. Initial and reconnect grants expire after 30 seconds, and none outlives its application session. Leaving the page retires its connection.

Every settings change carries the revision reviewed by the user. The manager compares it inside the same serialized operation as the write. Installation checks the exact current package digest and permissions again. The settings channel never accepts business commands or a caller-supplied trust flag. Frontend code runs in the application page and must still be trusted.

Only an authenticated settings connection can inspect a browser-selected package. The preview returns its manifest and digest. No browser-selected filename is passed to a filesystem operation. Installation sends the reviewed in-memory files again along with the approval. Ordinary plugin calls and the local CLI retain their original wire schemas.
