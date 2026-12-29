# Local conversation settings

The startup object needs an existing `workspacePath` and a POSIX `executablePath` containing only trusted absolute directories. The workspace cannot be the data root or a directory inside it. `readConfiguration` verifies the data root but does not create the provider home. Acquire the backend lock, then call `prepareHome(config)` before `verifyCodex(config)` to create the private `home` directory. Only this HOME and the explicit PATH enter the shared launch environment.

`openDataRoot()` selects `~/.oa/alpha/` unless `OA_DATA_ROOT` supplies an absolute path. Use the same setting for the application and CLI. Tests must set it to a private test directory. A new or empty directory receives an `oa-root.json` marker. Existing data must have a format 2 marker for the alpha channel. On a mismatch, select a separate empty directory instead of changing the marker.

## Login environment

`await getLoginEnvironment()` returns one frozen environment per process. Concurrent callers share the first read and the result, including a fallback. Per-process overrides belong on a copy. The conversation launcher still uses its explicitly configured HOME and PATH.

The login probe uses the inherited HOME, consulting the system account for a missing home or shell. A login file cannot redirect the returned HOME. Agent launches start from system variables only. Ordinary launches keep the inherited environment except the desktop runtime variables and `OA_DATA_ROOT`. Login scripts can supply secrets and tool settings; the result never includes `OA_DATA_ROOT`. Do not log or persist the result.

The probe runs one interactive login in a private session. On failure or after 30 seconds it cleans up that session and returns the filtered environment with one warning. A successful login leaves background programs running.

## Provider selection

Each entry in `providers` names the exact native `id`, its `family` and the public `model`. Select one or two entries with at most one per family. The supported families are `claude` and `codex`.

For derived providers, set `providerSource` to the absolute path of an administrator-approved JSON file and explicitly select the unique default model of each entry. The file must be owned by the current user, have one link, be protected against writes by other users, reside outside both configured directories and fit within 4 MiB. Keep the file private. The reader checks `agents.providers` for the exact selected IDs and verifies that each entry is enabled and extends its declared family. A missing definition, duplicate key, ambiguous identity, command override, unsupported option or mismatched default prevents startup.

The reader passes only approved definitions to the runtime in memory. It retains the label, model IDs, model labels, default flags and tool restrictions. Each derived definition must supply exactly its own HTTPS base URL and credential through `env`. Claude uses `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN`. Codex uses `OPENAI_BASE_URL` and `OPENAI_API_KEY`. Never log or persist the return value of `readConfiguration`. Only its `config` member is used to authorize requests or prepare summaries.

For built-in providers, omit `providerSource`, use the family as the ID and supply a model ID or null for the provider default. There is no automatic provider discovery or substitution. Removing a provider from the list disables it on the next launch.

## Codex shell snapshots

A derived Codex selection requires a dedicated application data root and a single native `codex` executable on the trusted PATH. The macOS signature check requires the OpenAI Developer ID and the Codex identifier. Use the directory containing the signed executable directly. A launcher, link, second candidate or unverifiable signature prevents startup. The built-in selections and Claude-only deployments skip this check.

Before creating any provider directory, the application resolves caller HOME and CODEX_HOME aliases through their existing ancestors. The data root may be a dedicated directory under HOME. It cannot contain that HOME or overlap its default or explicitly configured Codex profile. A private runtime lock or daemon record prevents provisioning.

On first use, the application creates `home/.codex` inside the configured root. It writes `config.toml` with `shell_snapshot = false` in the features table and records the directory identity in `oa-owner`. Directories must be owner-only with mode 0700 and both files must be single-link regular files with mode 0600. The application refuses to adopt an existing profile or overwrite changes. If a profile conflicts, preserve it and provision a separate private root.

Before starting the runtime and reconnecting offline, the application runs `codex features list` in the configured workspace with only the private HOME and trusted PATH. Both `shell_snapshot` and `shell_snapshot_v2` must report false. The table format was verified with Codex 0.177.4. The bridge also validates the pinned directories, settings, ownership record and signed executable identity before native catalog warm-up, Codex creation and follow-up turns. These local checks do not start the CLI. An unexpected replacement or conflicting configuration blocks dispatch. Keep the executable paths, private home and workspace settings under trusted control for the entire session. These checks cannot prevent concurrent changes by another process running as the same user or intercept autonomous launches inside Paseo. Native diagnostics can still record service addresses.

## Known limitations

The bootstrap summary includes the verified instance ID, workspace ID and directory, and connection status. Provider state is read independently through the native provider snapshot. The application owner must protect the source and private directories and provision trusted executables. The checks require POSIX ownership and directory permissions. Removing the provider home after shutdown removes the local files kept there. Paseo conversation data lives separately under the data root.
