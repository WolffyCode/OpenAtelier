---
description: "Describe Claude Code from the private Paseo daemon."
kind: "package-reference"
---

# @openatelier/agent-directory-paseo

English | [中文](README.zh.md)

## Summary

The Host describes Claude Code for each Host and working directory from the private daemon's snapshots, installation check and account status.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Follow the catalog with a Host and an optional working directory. The stream starts with a baseline and continues with upserts. Request an explicit refresh through the same catalog.

## Understand the implementation

The daemon resolves the executable. The catalog reads the snapshot, then checks the installation, then reads the account status. It checks the installation only for an enabled source and reads the account only for an installed command. Plan mode is removed from the offered modes and defaults. Each snapshot that starts or ends loading is reported to the runtime's exit protection. A refresh is protected from its request until the daemon answers. A lost connection reports the agent unreachable until another lease brings the daemon back. The entry never includes diagnostic text or executable paths.

## Model Experience

None, as these Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- The account status comes from the JSON `loggedIn` field of `claude auth status`, which Paseo appends to its diagnostic. Any other output reads as unknown. The tests use synthetic output and never run a real account command. The fake daemon tests cover mapping and ordering only. Source inspection of Paseo 0.21.4 (f2d79300, Claude provider agent.ts lines 2185–2197, 2261–2277 and 4423–4452, model-discovery.ts line 67) indicates that a missing command prevents SDK launch. Native SDK package resolution in a released worker remains untested.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-paseo/tests` on macOS.
