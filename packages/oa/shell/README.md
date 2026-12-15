---
description: "Window shell of the OpenAtelier canvas."
kind: "package-reference"
---

# @openatelier/shell

English | [中文](README.zh.md)

## Summary

This private browser plugin will occupy `root` and declare the stage and island slots. `./client/contract` holds the slot names and the island item order.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Register the canvas in `oa.shell.stage` and island items in `oa.shell.island.item` with an `order` from `ISLAND_ORDER`.

## Understand the implementation

The plugin is an empty skeleton. Only the contract module has content.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The plugin registers nothing yet; its behavior arrives with the canvas work.

### Dev Note

The package is private and is not published.
