---
description: "Infinite canvas, cards and the component contract of OpenAtelier."
kind: "package-reference"
---

# @openatelier/canvas

English | [中文](README.zh.md)

## Summary

This private plugin will draw the canvas and its cards. `./client/contract` is the component contract that component plugins write against, and `./types` holds the record ids shared with Host storage.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.canvas` for card placement, component registration and focus requests. Its public types live in `./client/contract`.

A component plugin merges its kind into `CanvasComponentStateMap`, registers a `CanvasComponentType` through `ctx.canvas.registerType`, and renders its body in `canvas.component.body` under its implementation key. Import the contract with `import type`; inject `canvas` for the service.

## Understand the implementation

The plugin is an empty skeleton. `tests/isolated/` holds four programs that compile the contract on its own, with two kinds in one package, with a target kind added from outside, and with two unrelated components together.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The plugin registers nothing yet; its behavior arrives with the canvas work.

### Dev Note

The package is private and is not published.
