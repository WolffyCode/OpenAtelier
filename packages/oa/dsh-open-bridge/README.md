---
description: "OpenAtelier handler of DSH right-sidebar open requests."
kind: "package-reference"
---

# @openatelier/dsh-open-bridge

English | [中文](README.zh.md)

## Summary

This private browser plugin receives right sidebar navigation requests while the canvas owns the window.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The plugin registers one open handler with `ctx.sidebarRight`. Disposing it restores the sidebar’s own navigation and availability checks.

## Understand the implementation

The handler captures the current canvas and the chat component matching the initiating Session. It logs those IDs, the entry kind and the trigger to the browser console without logging addresses or content. It shows a localized notice through the shared notification service.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The canvas cannot display these destinations yet. The handler reports all tab kinds as unavailable.

### Dev Note

The package is private and is not published.
