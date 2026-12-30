# Local conversation settings

The startup object needs an absolute `workspacePath` for new conversations. The workspace cannot be the filesystem root, the data root or a directory inside the data root. The configured folder is optional at runtime. The application never creates that folder. When reading a provider source, it checks both the specified and real paths to prevent a directory alias from placing the source inside the workspace. `readConfiguration` verifies the data root but does not create the provider home. Acquire the backend lock before starting the runtime. Its `launch()` callback supplies the shared login environment and the selected providers on startup and on takeover.

`openDataRoot()` selects `~/.oa/alpha/` for development or `~/.oa/v3-beta/` for the signed Beta unless `OA_DATA_ROOT` supplies an absolute path. Use the same setting for the application and CLI. Tests must set it to a private test directory. A new or empty directory receives an `oa-root.json` marker with a random host ID. `readHostId(root)` reads it independently of the private conversation service. A missing or invalid ID prevents startup. Existing data must have a format 2 marker for the running channel. On a mismatch, select a separate empty directory instead of changing the marker.

The root also records `canvasCreated: true` once a valid shared canvas exists. Under the exclusive data-root lease, `markCanvasCreated(root)` preserves the host ID and atomically updates this marker. Only an unmarked root with no canvas can initialize a new canvas.

## Login environment

`await getLoginEnvironment()` returns one frozen environment per process. Concurrent callers share the first read and the result, including a fallback. Per-process overrides belong on a copy. Terminal shells and the initial conversation launch share this login environment. A replacement requests a fresh login separately and requires success before the existing service can stop.

The login probe uses the inherited HOME, consulting the system account for a missing home or shell. A login file cannot redirect the returned HOME. Agent launches start from system variables only. Ordinary launches keep the inherited environment except the desktop runtime variables and `OA_DATA_ROOT`. Login scripts can supply secrets and tool settings; the result never includes `OA_DATA_ROOT`. Do not log or persist the result.

The probe runs one interactive login in a private session. On failure or after 30 seconds it cleans up that session and returns the filtered environment with one warning. A successful login leaves background programs running.

## Provider selection

The launcher reads the private JSON source on takeover and before a new daemon starts. Leave `providers` out to select every enabled Claude and Codex definition. Explicit selections narrow the set by ID and family. A model selection does not restrict provider discovery. Private settings never enter the bootstrap summary.

With both `providerSource` and `providers` omitted, a missing `~/.paseo/config.json` enables the built-in Claude and Codex commands independently. The launcher does not create this file. A later launch reads it if it appears. Invalid or unsafe files, missing explicit sources and missing named profiles still fail. Selecting only built-in IDs without an explicit source bypasses the file.

A source must be a regular unlinked file owned by the local user, protected against writes by others and outside both the default workspace and the application data directory. The reader rejects files over 4 MiB, duplicate JSON keys and ambiguous provider IDs. A malformed source raises a diagnostic without its contents.

`readProtection(cwd)` returns absolute configuration roots, source files and Codex image directories for backend file access checks. Relative settings are resolved in the conversation directory. The folders of every provider in the source are protected, also of those that are switched off or refused; the lock file keeps their paths, nothing else. The daemon's launch paths and its active private settings remain authoritative across backend replacement.
