---
description: "OpenAtelier built-in Session provider."
kind: "package-reference"
---

# @openatelier/agent-directory-builtin

English | [中文](README.zh.md)

## Summary

Manage embedded DeepSeek Sessions through the Host directory.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Load this plugin after the Host directory and the Session, Workspace, model and permission services. Use the directory for creation, rename, archive and restore. With Session status installed, the provider also offers read acknowledgements.

`suppliers` puts the model routes in order, with a `note` for each and `enabled: false` for one no new conversation is offered. `defaultSupplier` names the route new conversations start on; its first model then becomes the default of the deployment. Both change without a reload.

## Understand the implementation

The provider lists enabled model routes and permission presets. It creates a fresh Session in the selected Workspace or directory, then reads back the actual identity and choices. Retrying configuration applies only missing choices. Read acknowledgements stop at the latest completion in a published snapshot.

The model calls of a Session are read from its event log and from those of the subagents and side conversations it started (`src/calls.ts`). Each has the route of the request header before it. A second settlement of a step takes the place of the first unless a retry started in between.

## Model Experience

None, as managing Sessions and selecting models make no model requests.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The embedded DSH client still owns the conversation. Follow, send, respond and cancel through the directory return `unsupported`.

### Dev Note

Run `pnpm exec vitest run packages/oa/agent-directory-builtin` for the unit tests. `tests/builtin.e2e.ts` and `tests/shutdown.e2e.ts` start the built Desktop Host with an isolated profile and a local model adapter, so they belong to `pnpm run test:e2e`. Run `pnpm run build` first, then `pnpm run test:e2e packages/oa/agent-directory-builtin/`.
