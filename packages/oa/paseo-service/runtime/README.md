# Private Paseo runtime

The backend core owns one runtime per private application data root. Pass an absolute existing workspace directory, an owner-only data root, an isolated HOME and a trusted absolute PATH to `createPaseoRuntime`. The runtime starts the published Paseo daemon in its own Node process and connects through its private owner socket.

Call `connect()` on application startup and before taking a new connection. Concurrent callers share startup. Aborting a wait leaves the other callers connected. A successful connection contains the official client, its server ID, the verified workspace ID and an abort signal. Release subscriptions when that signal fires. Reconnect to obtain a fresh client. The runtime never replays agent requests.

## Provider configuration

Select one or two trusted derived profiles, at most one per Claude or Codex adapter. Keep the original profile ID, label, enabled flag, model list with one default and any tool restrictions. Supply the Claude token and HTTPS base URL or the OpenAI API key and HTTPS base URL in the corresponding profile's env. Command overrides and additional environment fields are rejected. A deployment using built-in providers or a keyless test command cannot mix them with these profiles.

The private configuration file contains the selected non-secret definitions. An inherited IPC channel carries adapter settings to the daemon in memory. Only the selected adapter receives its credential and route through Paseo's runtime settings. The base providers stay disabled. No provider credential is set in the shared daemon environment or launch arguments. Changes to provider selection require an application restart.

Treat the configured commands and the local application account as trusted. Each command can read its own environment. Paseo can include command diagnostics in native errors and conversation history. A command that prints a credential can expose it to readers of those records.

## Data and shutdown

Paseo keeps its identity, workspace records, conversations and caches under `paseo/` in the data root. The runtime stages the published server files with an empty built-in plugin directory. File logging, relay, usage reporting, web UI and external plugin loading are disabled. Paseo uses ephemeral loopback ports for internal services.

Call and await `close()` once the application stops accepting calls and has released subscriptions. This aborts the active connection, stops the owned daemon and removes its temporary files after exit. Persistent data remains until the owner removes that private installation.

The two processes exchange ownership evidence over their private IPC channel. If the application dies after that handoff, the surviving daemon stops Paseo, verifies the files and removes the temporary directory before releasing the lock. If only the daemon dies, the parent can retire its exact PID record after observing child exit. Reopening the same root preserves the server ID and conversations.

Before stopping the daemon, the worker verifies the private directory and both bound socket identities. Node and Paseo remove sockets by path on close. If a path has changed, the worker closes its agent sessions and flushes their records directly, then exits without invoking listener cleanup. Shutdown remains unconfirmed and the lease stays in place. A surviving parent also verifies any remaining socket before removing the directory.

## Known limitations

The application account must keep the runtime directory private throughout startup and shutdown. A replacement during the native close itself cannot be excluded by a preflight check. This package requires POSIX ownership checks and Unix sockets. A pre-existing lease or daemon record blocks launch. If both owners are lost, startup fails before handoff or the files have been replaced, automatic cleanup may be impossible. The runtime never takes over a process from disk. A shutdown error means exit or cleanup could not be confirmed.

`lockBackend(dataRoot)` takes the macOS exclusive lock for an already validated data directory. Keep its release function until the gateway and runtime have shut down, even if connecting to Paseo fails. A competing backend receives `oa:runtime.occupied` with the directory, PID and start time. The owner record is diagnostic only. Never remove or replace `backend.lock`.
