---
description: "OpenAtelier built-in Session provider."
kind: "package-reference"
---

# @openatelier/agent-directory-builtin

English | [中文](README.zh.md)

## Summary

Host package for built-in DeepSeek Sessions.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Use `AgentProvider` from `@openatelier/agent-contracts/host` for the directory registration.

## Understand the implementation

The Host project references Session and workspace controllers, models, permission presets and Session status.

## Model Experience

None, as the manifest makes no model requests.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The package has no registered provider yet.

### Dev Note

In 0312, the embedded client will retire its own Session id conversions and use the exports of this package.

The catalog generator requires a `.` entry for each workspace package, so the X3 implementation will replace this type-only entry.
