# Private Paseo runtime

The backend core owns one runtime per private application data root. Pass an absolute existing workspace directory, an owner-only data root, an explicit environment with HOME and PATH, and trusted local provider definitions to `createPaseoRuntime`. Each definition needs an explicit enabled flag. Supply provider credentials through the process environment only. Commands, arguments and model definitions are persisted. Provider env, options and params are rejected.

Call `connect()` on application startup and before taking a new connection. Concurrent callers share startup. Aborting a wait leaves the other callers connected. A successful connection contains the official client, its server ID, the verified workspace ID and an abort signal. Release subscriptions when that signal fires. Reconnect to obtain a fresh client. The runtime never replays agent requests.

## Data and shutdown

Paseo stores its identity, workspace records, conversations and logs under `paseo/` in the data root. The runtime writes the private daemon configuration there at launch. The supervisor runs from a temporary copy of the published server files with the built-in plugin directory empty. Relay, usage reporting, web UI and external plugin loading are disabled. The client uses the private owner socket. Paseo also binds its internal agent and terminal notification routes to an ephemeral loopback port.

Call and await `close()` once the application stops accepting calls and has released subscriptions. This aborts the active connection, stops the owned supervisor and removes its temporary files after exit. Persistent data remains until the owner removes that private installation.

## Known limitations

This package requires POSIX ownership checks and Unix sockets. A pre-existing lease or daemon record blocks launch, including after an unclean host exit. The runtime never takes over a process from disk. A shutdown error means exit or cleanup could not be confirmed.
