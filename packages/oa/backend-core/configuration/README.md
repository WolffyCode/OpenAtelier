# Local conversation settings

The backend core calls `readConfiguration` with a trusted startup object. Supply an existing owner-only `dataRoot`, an existing `workspacePath` outside that directory and a POSIX `executablePath` containing only trusted absolute directories. The workspace cannot contain the data root. The application creates a private `home` directory under the data root for provider processes. It passes that HOME and the explicit PATH to the runtime. Provider credentials and arbitrary environment entries are outside this configuration.

List one or both of `claude` and `codex` in `providers`. Each entry has a unique `id`, its native adapter `family` and a public `model` ID or null for the provider default. Omit a provider to disable it. The browser receives the verified instance ID, workspace ID and directory, connection status, provider IDs, families, configured models and live availability through `summarize`. The executable search path, data directory and raw catalog stay local.

## Known limitations

These checks require POSIX ownership and directory permissions. The application owner must provision the trusted executables and protect the private directory. Removing the provider home after shutdown removes the local files kept there. Paseo conversation data lives separately under the data root.
