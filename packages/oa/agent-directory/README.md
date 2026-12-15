---
description: "OpenAtelier agent directory."
kind: "package-reference"
---

# @openatelier/agent-directory

English | [中文](README.zh.md)

## Summary

Host package for agent discovery, Session lookup and conversation routing.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Use the service types from `@openatelier/agent-contracts/public` and the provider registry from `@openatelier/agent-contracts/host`.

## Understand the implementation

The Host project references the shared types and Typert. It has no dependency on a provider implementation.

## Model Experience

None, as the manifest makes no model requests.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The manifest declares dependencies. Remote services are not available yet.

### Dev Note

Keep provider SDKs in the packages that implement those providers.

The catalog generator requires a `.` entry for each workspace package, so the X2 implementation will replace this type-only entry.
