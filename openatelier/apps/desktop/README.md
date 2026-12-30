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

## Tagged beta builds

Only a push of a reviewed, protected `oa-v3-beta-X.Y.Z` tag starts the macOS workflow. Do not move or reuse a tag. The package job uses the `publish` environment and read-only repository access. It checks pinned tool archives, installs both frozen projects, builds and checks the v3 workspace and desktop, and runs the signing tool in a separate step. Only that step receives the two certificate inputs. A missing or wrong identity fails the build. Both the app and the copy extracted from the ZIP must satisfy the fixed requirement in `product.json`.

Write the release notes in `openatelier/apps/desktop/release-notes/X.Y.Z.md`, one UTF-8 Markdown bullet per line starting with `- `. No heading or blank lines. The updater and the prerelease page share this text. Missing notes stop packaging.

The Actions artifact contains `OpenAtelier-v3-beta-X.Y.Z-mac-arm64.zip`, `stable-mac.yml` and `SHA256SUMS`. The artifact is downloadable by signed-in GitHub users of this public repository for up to seven days. Download and unpack the outer artifact. Compare the ZIP digest to the package job summary, run `shasum -a 256 -c SHA256SUMS`, then validate the inner ZIP before approving. The updater consumes the inner ZIP directly.

Publication is off unless the repository variable `OA_V3_PUBLISH_ENABLED` is exactly `true` when the run starts. Before enabling it, restrict both environments to the protected tag pattern. Require the designated reviewer for `oa-v3-release`, disallow administrator bypass and set its `OA_V3_REVIEWER_ID` variable to that reviewer's numeric GitHub account ID. Do not store signing keys in this environment. If the reviewer also pushes the tag, the environment must permit their review.

The release job requires an approval for that environment and user in this run's review history. When re-running, enter `RUN_ID.RUN_ATTEMPT` as the entire approval comment for the new attempt. Missing review evidence stops publication. The job rechecks the version, ZIP SHA-256 from the package job, the updater's SHA-512 and the checksums file. It never builds or signs. The job uploads the ZIP, manifest and checksums to a draft on the protected version tag, verifies every digest and publishes it as an immutable prerelease without changing Latest. The one-file feed branch advances by a fast-forward only after all attachments match. On a failed feed update, repeat the approved job with the same artifact. A conflicting or newer release stops publication. Ship corrections as a higher version.

## Update drill

A push to a branch named `oa-v3-update-drill-*` requests an update drill on a GitHub-hosted Mac. The workflow has read-only repository access, uses no release secrets and publishes no release. It builds disposable versions 0.8.0 and 0.8.1 from the pushed commit, signs both with a certificate made for that run and serves updates on 127.0.0.1.

The driver opens 0.8.0 once. It starts a terminal counter and a conversation with a local stand-in CLI, then checks for updates in About. The first ZIP has a damaged byte. The page must reject it and keep the installed copy and running processes. The driver retries with the original ZIP and confirms installation. Only the native installer may replace the application and open 0.8.1. The drill checks its launchd job, installation and launch log, the application path, process changes, version, code directory hash and signature.

The original terminal must keep counting and accept another command. The old guard and backend must exit while the original service finishes the answer. The replacement service must handle a follow-up in the same conversation. Each prompt must reach its CLI once. Quitting the new version must stop the remaining processes.

The run artifact retains the session checks, stage results in `events.jsonl` and screenshots of the update card and confirmation for seven days. It contains no application bundle. For local checks, run Node 24 with `node --test --test-timeout=60000 ../../openatelier/scripts/v3/update-drill/drill.test.mjs` from an installed `packages/oa` workspace. The full driver refuses local execution.
