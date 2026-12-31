# OpenAtelier v3 for macOS 14.0 or later on Apple silicon

The packager checks the minimum macOS version of every bundled arm64 executable and native library against the application’s declared minimum.

The Electron window opens the Web application through the packaged Node executable. Closing the window leaves the guard and its workers running. Quit from settings to stop them.

The Beta app icon comes unchanged from OpenAtelier 88e192d64e, apps/desktop/oa-icons/beta/icon.icns. Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.

## Build a signed application

Run from the repository root with the official macOS arm64 Node 24.23.0 distribution, pnpm 11.28.5, Git, tar and the macOS command line tools. The packager reads the following environment variables.

| Name | Value |
| --- | --- |
| `OA_ELECTRON_ZIP` | Path to the official Electron 44.11.5 darwin-arm64 ZIP |
| `OA_RCODESIGN` | Path to the macOS universal rcodesign 0.29.0 executable |
| `OA_MAC_SIGNING_P12` | Base64 PKCS#12 identity provided by the signing environment |
| `OA_MAC_SIGNING_P12_PASSWORD` | Password provided by the same environment |

Keep credentials out of shell history, the repository, logs and application resources. The build subprocess receives a limited environment without the signing credentials. The signing tool reads owner-only temporary files and does not require a keychain import. The packager checks the Electron and signing tool digests. For an offline build, populate the pnpm store first and set `OA_OFFLINE=1`. Set `OA_PNPM_STORE` and `OA_PNPM_CACHE` to reuse specific pnpm directories.

With a reviewed commit, a three-part version and a **new** output directory, run

```sh
node openatelier/apps/desktop/scripts/pack.mjs "$COMMIT" "$VERSION" "$OUT"
```

The result is `OpenAtelier v3 Beta.app` in that directory. It contains the Web build, production dependencies, Node, the window and the app icon from the selected revision or pinned inputs. The build identifier is the first ten hexadecimal digits of the full commit. The signing time is the commit time. The packager creates no publication.

For an isolated test identity only, append `--test-certificate "$TEST_SHA1"` with the uppercase leaf certificate fingerprint (40 hex digits). The identity still comes from the environment. Keep this test application outside the Applications folder. Never release a test build.

Build twice from the same commit, version, identity and toolchain into separate new directories. To compare file contents, modes and symbolic links including signed executables, run

```sh
node openatelier/apps/desktop/scripts/compare.mjs "$FIRST/OpenAtelier v3 Beta.app" "$SECOND/OpenAtelier v3 Beta.app"
```

## First launch

The application uses the current user's `~/OpenAtelier v3 Beta` workspace and creates a private `desktop.json` under the channel data root when needed. An explicit `OA_CLIENT_CONFIG` selects a private local deployment file instead. Configuration and workspace paths are resolved on the target Mac. For hidden verification use an isolated login, data root, `OA_CLIENT_USER_DATA`, fake providers and `OA_CLIENT_HIDDEN=1`.

The v3 Beta uses `com.wolffycode.openatelier.v3.beta`, a separate Electron profile and `~/.oa/v3-beta/`. The development checkout uses Alpha and never reads the Beta feed. The older Beta directory `~/.oa/beta/` belongs to OpenAtelier 2.

## Desktop updates

The desktop uses a separate frozen pnpm project. Run `pnpm install --frozen-lockfile --ignore-scripts` here before `pnpm typecheck` and `pnpm test`. Electron comes from the verified ZIP, so the install hook is unnecessary. The application build bundles the main-process updater and its isolated preload from the same commit.

Signed beta builds read `stable-mac.yml` from the `oa-v3-beta-feed` branch on raw.githubusercontent.com with a cache-busting query. Each entry names the absolute GitHub release URL for the matching version tag. Download and installation are separate actions. The shell never requests a server shutdown. A test certificate has no update source unless the builder receives `OA_TEST_FEED`, an HTTP directory on 127.0.0.1 ending in a slash. Release builds reject this override. Feed selection happens at packaging time.

On macOS the desktop records the accepted handoff in its private profile when the native updater starts quitting. During installation a second launch of the old version checks the pending version, destination, private native request and running installer for this user. On a match it exits before opening a window or starting a backend. When the old desktop quits for an accepted update, a separate macOS panel shows the installation and startup stages. Dismissing it leaves installation running. The panel exits on the new window’s arrival or a request to hide or close it. A failed handover or missing confirmation offers to open the application for a check. A retry still requires the normal checks and user confirmation in About. A missing record, expired request, unavailable installer or different version permits startup. If an attempted update left the previous version installed, the matching prepared version can be retried in About. A matching new launch consumes the handoff and brings its main window forward once. Subsequent explicit opens restore the existing window or recreate a closed one.

## Publish a Beta

Commit a new three-part `betaVersion` in `product.json` with `release-notes/X.Y.Z.md`. Each line of the UTF-8 notes is a Markdown bullet starting with `- `. The updater and the public prerelease page share the same notes. From a clean checkout of that commit, the authorized maintainer runs this command at the repository root.

```sh
node openatelier/apps/desktop/scripts/push-beta.mjs
```

This command sends one atomic push to the protected `beta` branch and the matching immutable `oa-v3-beta-X.Y.Z` tag. The branch must fast-forward. Only a push to `beta` starts the release workflow. A branch push without a matching version tag fails before signing a new version. A push for the already active version skips publication. Only maintainers may create these tags.

The signing job checks the pinned tools, frozen dependencies, builds and desktop tests. Only the signing step receives the fixed certificate inputs from the `publish` environment. It verifies the signed bundle and an extracted copy. Signed-in GitHub users can download the ZIP, manifest and SHA256SUMS from the workflow for seven days.

After a successful build, the publish job verifies the exact artifact by ID, SHA-256 and SHA-512. It checks the branch and tag against the run commit, fills a draft and publishes an immutable prerelease without changing Latest. The single-file update branch advances by fast-forward only after all three attachments match. To resume a failed publish step, rerun that job with its existing artifact. Release corrections with a higher version.

For 0.1.1, a separate GitHub-hosted Mac must first open the public 0.1.0 build, validate its signature and confirm that About reports it as current. After publication a fresh Mac opens the same 0.1.0 ZIP and installs 0.1.1 through About. It checks the native installer log, process replacement, signed installed code, running terminal and continued conversation with an isolated CLI fixture.

## Update drill

A push to a branch named `oa-v3-update-drill-*` requests an update drill on a GitHub-hosted Mac. The workflow has read-only repository access, uses no release secrets and publishes no release. It builds disposable versions 0.8.0 and 0.8.1 from the pushed commit, signs both with a certificate made for that run and serves updates on 127.0.0.1.

The driver opens 0.8.0 once. It starts a terminal counter and a conversation with a local stand-in CLI, then checks for updates in About. The first ZIP has a damaged byte. The page must reject it and keep the installed copy and running processes. The driver retries with the original ZIP and confirms installation. Only the native installer may replace the application and open 0.8.1. The drill checks its launchd job, installation and launch log, the application path, process changes, version, code directory hash and signature.

The original terminal must keep counting and accept another command. The old guard and backend must exit while the original service finishes the answer. The replacement service must handle a follow-up in the same conversation. Each prompt must reach its CLI once. Quitting the new version must stop the remaining processes.

The run artifact retains the session checks, stage results in `events.jsonl` and screenshots of the update card and confirmation for seven days. It contains no application bundle. For local checks, run Node 24 with `node --test --test-timeout=60000 ../../openatelier/scripts/v3/update-drill/drill.test.mjs` from an installed `packages/oa` workspace. The full driver refuses local execution.

## Update diagnostics

After a confirmed installation request or a matching updated launch, the desktop records local milestones in the Electron profile under `logs/update.jsonl`. The journal contains timestamps, desktop versions, a random installation ID when available, process and window IDs, event names and window visibility flags. Display intersection alone does not establish that the window is unobscured. A ready page requires the workspace and a hidden disconnect notice in that desktop window. The panel observes fixed stage names in new entries in the application’s own ShipIt log after installation is requested. The first bundle move after installation begins marks the start of replacement. When a local timestamp is available the journal records it as `nativeAt` separately from the observation time `at`. Missing or rotated native logs do not prevent installation. The journal is private to the user, is never uploaded, and starts over at 256 KiB. Delete it with the desktop closed to clear it.
