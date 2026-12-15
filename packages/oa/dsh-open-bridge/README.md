---
description: "OpenAtelier handler of DSH right-sidebar open requests."
kind: "package-reference"
---

# @openatelier/dsh-open-bridge

English | [中文](README.zh.md)

## Summary

This private browser plugin will take the open requests DSH sends to its right sidebar, which the canvas does not draw.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The desktop composition loads it; nothing imports it.

## Understand the implementation

The plugin is an empty skeleton plus a consumer that finds the chat component of a request's source Session.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The plugin registers nothing yet; its behavior arrives with the canvas work.

### Dev Note

The package is private and is not published.
