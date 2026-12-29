# Local terminals

`Records.open(root, endpoint?)` recovers abandoned sessions before publishing the new private record. Discovery returns only running endpoints. Records contain the host identity, optional private endpoint and the IDs and process identities of its shells. Shell output and command lines are not persisted. Failed record writes are logged without aborting other terminals.

`openShell` uses the supplied login environment and directory. Wait for `registered` to confirm process identity. Explicit close terminates the shell's macOS session, not its descendants by parentage. The session ID survives reparenting, but a server that creates its own session no longer belongs to this terminal. A shell exiting on its own does not trigger signals to other processes. Recovery ignores previous-boot records and reused PIDs.

Build the guard dependency first. `pnpm test` runs the normal checks and `pnpm stress` runs repeated shutdowns and memory checks.
