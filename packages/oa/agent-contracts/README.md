---
description: "Identifier types of the OpenAtelier agent protocol."
kind: "package-reference"
---

# @openatelier/agent-contracts

English | [中文](README.zh.md)

## Summary

This private package holds the identifier types of the OpenAtelier agent protocol. It has types only, so Host and browser programs both import it. The `./ids` entry defines `OaSessionId`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Import `OaSessionId` from `@openatelier/agent-contracts/ids` with `import type`. Other packages reference it and never define their own copy. A DSH `SessionId` and an `OaSessionId` carry different brands, so assigning one to the other fails to compile. Code that crosses between them calls the conversion functions of the package that owns the crossing.

## Understand the implementation

`OaSessionId` is a branded string from `@deepseek-ai/dsh-brand`. The package compiles as one project with no DOM types and no browser package references. The package root re-exports the same type because every workspace package has an entry module; consumers import `./ids`.

## Model Experience

None, as the package only declares types.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Only `./ids` exists. Protocol message types arrive in later entries of this package.

### Dev Note

The package has no runtime code, so it is not a dependency of the desktop Host and is not packed.
