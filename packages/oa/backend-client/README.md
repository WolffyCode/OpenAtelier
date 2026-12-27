---
description: "The OpenAtelier backend service for plugins of the interface."
kind: "package-reference"
---

# @openatelier/backend-client

English | [中文](README.zh.md)

## Summary

This private browser plugin gives the interface and its plugins the backend service, addressed by computer.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Take types from [`backend-contract`](../backend-contract/README.md). Plugins of the interface use this package for calls and never a Paseo package.

<a id="understand-the-implementation"></a>
## Understand the implementation

The methods come from the interface table, so a new row needs no code here.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The plugin provides nothing yet, and no profile mounts it.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
