# Private Paseo runtime

The backend core owns one runtime per private application data root. Pass an absolute existing workspace directory, an owner-only data root, an isolated HOME and a trusted absolute PATH to `createPaseoRuntime`. The runtime starts the published Paseo daemon in its own Node process and connects through its private owner socket.

Call `connect()` on application startup and before taking a new connection. Concurrent callers share startup. Aborting a wait leaves the other callers connected. A successful connection contains the official client, its server ID, the verified workspace ID and an abort signal. Release subscriptions when that signal fires. Reconnect to obtain a fresh client. The runtime never replays agent requests.

## Provider configuration

Select one or two trusted derived profiles, at most one per Claude or Codex adapter. Keep the original profile ID, label, enabled flag, model list with one default and any tool restrictions. Supply the Claude token and HTTPS base URL or the OpenAI API key and HTTPS base URL in the corresponding profile's env. Command overrides and additional environment fields are rejected. A deployment using built-in providers or a keyless test command cannot mix them with these profiles.

The private configuration file contains the selected non-secret definitions. An inherited IPC channel carries adapter settings to the daemon in memory. Only the selected adapter receives its credential and route through Paseo's runtime settings. The base providers stay disabled. No provider credential is set in the shared daemon environment or launch arguments. Changes to provider selection require an application restart.

Treat the configured commands and the local application account as trusted. Each command can read its own environment. Paseo can include command diagnostics in native errors and conversation history. A command that prints a credential can expose it to readers of those records.

## Data and shutdown

Paseo keeps its identity, workspace records, conversations and caches under `paseo/` in the data root. The runtime stages the published server files with an empty built-in plugin directory. File logging, relay, usage reporting, web UI and external plugin loading are disabled. Paseo uses ephemeral loopback ports for internal services.

Call `await lockBackend(dataRoot)` after validating the directory and before preparing the private home. Keep the release function until the gateway, other domains and runtime have shut down, even when Paseo fails to start. For guarded starts `await lockBackend(dataRoot, true)` retries lock contention for up to ten seconds. A competing backend receives `oa:runtime.occupied` with the directory, PID and start time. The owner record is diagnostic only.

On macOS the backend and daemon use separate kernel locks, `backend.lock` and `paseo.lock`. Both files persist. Never unlink, replace or rename them. The launcher opens the daemon lock before preparing the stage, passes the open descriptor to the worker and closes its own copy. The worker retains it until process exit. If the old worker is still stopping, a new runtime waits within its startup deadline; a later connection can try again.

Call and await `close()` after stopping new work and releasing subscriptions. On backend loss the worker still stops Paseo and cleans its own stage. Killing either process releases only the locks it held. After both are lost, the next launch can recover the recorded private stage and stale PID file once it owns the daemon lock. A stale record is only a cleanup hint: the lock and private temporary directory must both match before deletion. Missing listener records do not block recovery. An unreadable record is reported without its contents and startup continues. It never signals a process identified only by a file. Server identity and conversations remain in the private data directory.

Before stopping the daemon the worker verifies its private directory and both bound sockets. Node and Paseo unlink socket paths on close. If a path was replaced, the worker closes its agent sessions and flushes records without invoking listener cleanup. A shutdown error means exit or cleanup could not be confirmed. Keep the runtime directory private throughout startup and shutdown: a replacement during native close cannot be excluded by a preflight check.
