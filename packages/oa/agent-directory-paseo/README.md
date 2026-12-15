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

Follow the catalog with a Host and an optional working directory. The stream starts with a baseline and continues with upserts. Request an explicit refresh through the same catalog. Follow the Session view per installation. Create a Session with the directory's reservation, then send its first message separately.

## Understand the implementation

The daemon resolves the executable. The catalog reads the snapshot, then checks the installation, then reads the account status. It checks the installation only for an enabled source and reads the account only for an installed command. Plan mode is removed from the offered modes and defaults. Each snapshot that starts or ends loading is reported to the runtime's exit protection. A refresh is protected from its request until the daemon answers. A lost connection reports the agent unreachable until another lease brings the daemon back. The entry never includes diagnostic text or executable paths.

The Session view lists every page of Claude agents, archived ones included, and then applies the daemon's upserts and removals. Each agent maps to a native reference under this installation. The `oa.sessionId` agent metadata carries the Session id the directory reserved. Creation first checks the selected model and mode against the current snapshot for the directory. Plan mode is refused, and creation fails when no allowed default mode exists. It then opens the directory and creates an agent with no prompt and no title, under an idempotency key derived from the reservation. Delivery reuses the directory's message id, so the daemon's receipt for that id prevents a second delivery. A busy agent is refused instead of interrupted or queued, unless its newest turn holds this message. Such a retry goes to the daemon, which answers it from the receipt.

## Model Experience

None, as these Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- The account status comes from the JSON `loggedIn` field of `claude auth status`, which Paseo appends to its diagnostic. Any other output reads as unknown. The tests use synthetic output and never run a real account command. The fake daemon tests cover mapping and ordering only. Source inspection of Paseo 0.21.4 (f2d79300, Claude provider agent.ts lines 2185–2197, 2261–2277 and 4423–4452, model-discovery.ts line 67) indicates that a missing command prevents SDK launch. Native SDK package resolution in a released worker remains untested.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-paseo/tests` on macOS.
