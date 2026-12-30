# Local process guard

`launchGuard` takes a verified private data root, an application version, and a backend program. It resolves after startup, focus, or handover. Only the backend uses `guardClient(context.guard)` to start, query and stop named workers or confirm application exit. Whatever the backend's `context.onOpen` handler returns reaches the launcher as `reply`, after a start, a focus and an update. The guard neither reads nor logs it.

A program is an absolute Node module path exporting `start(context)` and `stop()`. Resolve start at readiness and stop after cleanup. `context.self` is the identity the guard reports for this process, and `context.requestStop()` ends it the same way a stop does. `stop()` may run while `start()` is pending or after it fails. Clean up partially created resources as well as ready ones. Arguments and input travel on private pipes, not the command line. Supply only the intended environment. Set `ownsDescendants` when a forced stop must also end everything the program started, even in other sessions. The guard writes local socket addresses and process identities under `run/guard` and failure categories under `logs/guard.log`. It doesn't capture application output.

Only the last guard to claim a worker controls it. The listener opens before the program starts. A claim ends the ten-second orphan grace; the separate readiness deadline is sixty seconds. An explicit stop remains effective during handover. A stopped name is reusable only after exit.

`get(name)` immediately reports the current identity, including a started process that is still stopping. Before startup completes it returns null. A backend taking over a service can call `settled(name)` to wait for that name's pending start or stop before deciding whether to adopt the process. Other names and normal queries do not wait for the transition.

## Changing versions

Launching another version replaces the guard and the backend. Named workers keep running.

1. The old backend's `context.onReplace` handler saves what it must. If it throws, nothing changes and the launcher gets `oa:launch.unsaved` with that message. A crash or a broken control connection also refuses the change. Ten seconds without an answer yields `oa:launch.unresponsive`. The owner may choose `allowUnresponsive` for one more launch. It asks for a fresh save and can proceed after another ten seconds of silence. An explicit refusal, including a window that did not answer, still blocks it.
2. The old guard stops its backend and announces the handover. The new guard claims every worker, takes the lease, and tells the workers that the handover is over. The old guard exits.
3. The new guard starts its backend. If that fails, the launcher gets `oa:launch.kept`. The new guard and the workers stay, and the next launch only starts the backend again. There is no return to the old version.

`context.mode()` tells a backend whether it continues its predecessor. It answers `resume` for ten seconds after a backend that was up has gone, and `fresh` after that, in a new guard, or once a start has failed. The time counts from when the guard told the backend to stop. After a crash it counts from the last second in which the guard is known to have been awake, so time that the guard itself spent suspended is included. Nobody holds the backend's port in between, so ask before listening and again after.

If the new guard disappears before it takes the lease, the old guard claims the workers again and restarts its backend. If it disappears between taking the lease and the last step, the workers wait sixty seconds for another guard and then stop.

A suspended worker can't delay the change. Each step waits two seconds for an answer and goes on. The messages stay queued, so the worker belongs to the newest guard as soon as it resumes. Claims carry the time they were made, because those of several guards can arrive together.

`installed` names a file and its expected content. Before the guard starts any process it checks that file, and reports `oa:launch.replaced` when the installation has changed. Running workers aren't affected.

## Tests

Run `pnpm test` for lifecycle checks and `pnpm stress` for repeated socket handovers. The stress suite uses both short socket tests and real guard processes with the production deadlines. Each real launch has an independent birth trace. Test barriers suspend selected protocol transitions. The missing-announcement case suppresses delivery of the handover message; all claims, commits, signals, workers and login-independent zsh processes are real.

An application without a guard, such as a test, can hold one program with `localWorker(root)`. It gets the same wrapper and ends with the process that started it.
