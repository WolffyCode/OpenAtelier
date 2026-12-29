# Local terminals

The host runs macOS login shells on pseudoterminals with the caller's login environment. Each zsh reports command and prompt transitions through its private startup directory. Transitions replace the shell's process list under `run/terminal`; the file contains process identities, not terminal contents. Normal closure removes the startup directory.

After a host crash, recovery acts only on recorded PID and start-time pairs. It never looks up a released terminal device. A detached service that has left the list stays running. A hangup-resistant process started after the last snapshot may survive. There is no background process scan.

Run `pnpm test` for the lifecycle checks and `pnpm stress` for the repeated concurrent-close test. Build the guard dependency first.
