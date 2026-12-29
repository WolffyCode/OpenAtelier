# Local process guard

`launchGuard` takes a verified private data root, application and service versions, and a backend program. It resolves after startup, focus, or handover. Only the backend uses `guardClient(context.guard)` to start, query and stop named workers or confirm application exit. Whatever the backend's `context.onOpen` handler returns reaches the launcher as `reply`, after a start, a focus and an update. The guard neither reads nor logs it. A new backend that cannot reply rolls its update back. `context.onUpdate` answers another version's takeover; return `null` to cancel or `{ stop }` with the incompatible worker names.

A program is an absolute Node module path exporting `start(context)` and `stop()`. Resolve start at readiness and stop after cleanup. `stop()` may run while `start()` is pending or after it fails. Clean up partially created resources as well as ready ones. Arguments and input travel on private pipes, not the command line. Supply only the intended environment. The guard writes local socket addresses and process identities under `run/guard` and failure categories under `logs/guard.log`. It doesn't capture application output.

Run `pnpm test` for lifecycle checks and `pnpm stress` for repeated socket handovers.

Only the last guard to claim a worker controls it. The listener opens before the program starts. A claim ends the ten-second orphan grace; the separate readiness deadline is sixty seconds. An explicit stop remains effective during handover. A stopped name is reusable only after exit. `context.updateFailed` tells the resumed backend whether its predecessor rolled back an update.

The stress suite uses both short socket tests and real guard processes with the production deadlines. Each real launch has an independent birth trace. Test barriers suspend selected protocol transitions. The missing-announcement case suppresses delivery of the handover message; all claims, commits, signals, workers and login-independent zsh processes are real.
