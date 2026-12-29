# Private conversation bridge

`startPaseoBridge` validates the [local configuration](../configuration/README.md) and acquires the backend lock before preparing its home. Unguarded starts reject competing owners immediately. A guarded backend calls `startPaseoBridge(options, true)` to wait up to ten seconds for that lock only, even on a new guard's first launch. Other errors are not retried. It starts the [Paseo runtime](../../paseo-service/runtime/README.md) in the background. The gateway can listen and serve the layout while the first connection is pending. A failed connection rejects the waiting calls with the original error; the next call can try again.

## Requests

The gateway supplies positional arguments for direct calls. The bridge uses the [capability table](../../contracts/backend/README.md) to select the native client method and returns its result unchanged. The caller supplies the creation intent, including provider, working directory and any retry identifiers. Paseo chooses defaults and decides whether a conversation can be resumed or a permission can be answered. Bootstrap returns the instance ID, status and default workspace; provider discovery is a separate request.

On disconnect, submitted calls first surface the original native failure, including creation-specific errors. If the operation remains pending after the native promise handlers run, the connection failure ends the wait. Watches also end with the connection reason. The bridge never replays a call after losing its connection. A missing receipt does not establish whether the operation ran. Keep provider output and error details out of logs.

## Observations and shutdown

Each watch owns a separate native subscription. Its single reader receives each `snapshot` and `update` in callback order. Release the handle when done. Releasing one handle neither cancels the turn nor affects other observations. Request cancellation explicitly to stop a turn.

Keep the bridge alive until the gateway has stopped. Await `bridge.close()` to release remaining observations, shut down the runtime and release the backend lock. Repeated shutdown requests share one completion.

The service tests exercise the official client and daemon using a local stdio fixture without a provider account.
