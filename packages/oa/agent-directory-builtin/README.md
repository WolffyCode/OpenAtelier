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

## Understand the implementation

The provider lists enabled model routes and permission presets. It creates a fresh Session in the selected Workspace or directory, then reads back the actual identity and choices. Retrying configuration applies only missing choices. Read acknowledgements stop at the latest completion in a published snapshot.

## Model Experience

None, as managing Sessions and selecting models make no model requests.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The embedded DSH client still owns the conversation. Follow, send, respond and cancel through the directory return `unsupported`.

### Dev Note

In 0312, the embedded client will retire its own Session id conversions and use the exports of this package.

The Host exports `toOaSessionId` and `toDshSessionId`. Run `pnpm exec vitest run packages/oa/agent-directory-builtin` after building the Desktop Host. The integration test uses an isolated profile and a local model adapter.
