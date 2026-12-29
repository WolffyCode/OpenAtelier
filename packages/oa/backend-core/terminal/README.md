# Local terminals

`Records.open(root, endpoint?)` recovers abandoned sessions before publishing the new private record. Discovery returns only running endpoints. Records contain the host identity, optional private endpoint and the IDs and process identities of its shells. Shell output and command lines are not persisted. Failed record writes are logged without aborting other terminals.

`openShell` uses the supplied login environment and directory. Wait for `registered` to confirm process identity. Explicit close terminates the shell's macOS session, not its descendants by parentage. The session ID survives reparenting, but a server that creates its own session no longer belongs to this terminal. A shell exiting on its own does not trigger signals to other processes. Recovery ignores previous-boot records and reused PIDs.

Build the guard dependency first. `pnpm test` runs the normal checks and `pnpm stress` runs repeated shutdowns and memory checks.

`Shadow` serializes complete output and snapshots on the same queue. One headless emulator handles program queries; each attachment gets a screen and the current size owner. Acknowledgements report processed input, not visibility. An unresponsive output consumer is skipped after half a second and only needs a new screen if it missed a change. A pending screen has no timeout: reaching the output window drops its deferred changes rather than throttling other consumers. A failed send disconnects only that consumer.
