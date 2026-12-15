---
description: "Isolate the local Paseo supervisor."
kind: "package-reference"
---

# @openatelier/paseo-runtime

English | [中文](README.zh.md)

## Summary

The desktop Host prepares a private daemon directory and a restricted process environment.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Supply the canonical desktop root and channel from desktop identity. The supervisor needs a resolved server entry inside the installation.

## Understand the implementation

The runtime checks storage ownership, marker permissions and the server entry files before use. It forwards the command path, locale, temporary directory, home and proxy settings. Host credentials and preload options stay in the Host.

## Model Experience

These Host checks make no model requests.

#### KV Cache effect

The checks do not change prompts or cache keys.

## Known Limitations and Deferred Work

- This module prepares launch inputs. It does not activate a daemon.

### Dev Note

Run `node --test packages/oa/paseo-runtime/tests/*.test.mjs` on macOS.
