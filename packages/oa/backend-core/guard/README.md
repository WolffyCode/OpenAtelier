# Local process guard

`launchGuard` takes a verified private data root, application and service versions, and a backend program. It resolves after startup, focus, or handover. Only the backend uses `guardClient(context.guard)` to start, query and stop named workers or confirm application exit. The backend registers a focus/update handler with `context.onOpen`; return `null` to cancel an update or `{ stop }` with the incompatible worker names.

A program is an absolute Node module path exporting `start(context)` and `stop()`. Resolve start at readiness and stop after cleanup. Arguments and input travel on private pipes, not the command line. Supply only the intended environment. The guard writes local socket addresses and process identities under `run/guard` and failure categories under `logs/guard.log`. It doesn't capture application output.

Run `pnpm test` for lifecycle checks and `pnpm stress` for repeated socket handovers.
