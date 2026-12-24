---
description: "Resolve OpenAtelier desktop channels, data directories and Host settings."
kind: "package-reference"
---

# @openatelier/identity

English | [中文](README.zh.md)

## Summary

The desktop packager, shell and development launcher use this private ESM library. The default package channel is `alpha`. A `dev` identity requires the absolute desktop directory.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Call `desktopIdentity` and `desktopPaths` before startup. `initializeDesktopRoot` verifies the channel and format in `oa-root.json` before creating component directories. `configureDesktopEnvironment` sets the shell and Host environment and preserves the shared agent directory setting. It sets `DSH_DESKTOP_STARTUP_WELCOME=off` so the workspace opens even without an API key. Users can configure providers in Settings → Models.

`desktopUpdateFeedUrl` names the folder a signed package reads its updates from: the files of one GitHub release, with the tag `openatelier-2.0-<channel>-<target>` such as `openatelier-2.0-alpha-mac-arm64`. Such a release has to carry `stable-mac.yml` with the packages it names, and be marked as a prerelease: OpenAtelier 1 reads the release GitHub calls the latest.

## Understand the implementation

The development bundle ID and inspector ports derive from the same directory hash. Packaged applications read the channel from application metadata. Display names and persistent folder names have separate fields. All channels share `desktopIdentity().productVersion` in `index.mjs`. Change this field for an OpenAtelier release. The bundled DSH packages keep their own versions for compatibility checks.

## Model Experience

Indirectly, through the model adapter that reads the product version and channel to build the User-Agent header.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The library checks the root marker and leaves migration to the storage owner. Debug port availability is checked by the launcher.

### Dev Note

Check channel changes with `node --test packages/oa/identity/tests/identity.test.mjs`.
