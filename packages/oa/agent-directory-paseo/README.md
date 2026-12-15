---
description: "Inspect the external Claude Code installation."
kind: "package-reference"
---

# @openatelier/agent-directory-paseo

English | [中文](README.zh.md)

## Summary

The Host uses the daemon's installation API to distinguish a missing executable from a failed inspection.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Supply the current client to the installation check before requesting authentication or model information.

## Understand the implementation

The daemon resolves the executable. The adapter returns the installation state and optional version, excluding diagnostic text and executable paths.

## Model Experience

None, as these Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- An installed executable alone does not establish authentication or model availability. The fake daemon tests cover status mapping only. Source inspection of Paseo 0.21.4 (f2d79300, Claude provider agent.ts lines 2185–2197, 2261–2277 and 4423–4452, model-discovery.ts line 67) indicates that a missing command prevents SDK launch. Native SDK package resolution in a released worker remains untested.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-paseo/tests` on macOS.
