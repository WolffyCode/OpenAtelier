---
description: "Session choices and editor hints for OpenAtelier conversations."
kind: "package-reference"
---

# @openatelier/chat-composer-model

English | [中文](README.zh.md)

## Summary

The embedded conversation plugin owns a registry of composer models. The default configuration lists DeepSeek, Claude and Codex in display order. Only the DSH backend can send messages. The two local CLI entries remain unavailable.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Call `createComposerRegistry(ctx, config)` once per plugin and `open(binding, instance)` for each retained Session surface. Read the snapshot through `getSnapshot`, subscribe to changes and dispose the surface on unmount. The plugin disposes its registry on unload.

## Understand the implementation

Each surface browses its own model list. Selecting a model or effort updates the shared Session through its model directory. The registry remembers successful choices in memory by host, runtime and connection until the plugin unloads. The editor owns submission and keyboard events. The model supplies hints and handles picker navigation.

## Model Experience

The selected model and reasoning effort apply through the existing Session selection service. Picking a suggested prompt fills the draft for editing.

#### KV Cache effect

The composer adds no prompt prefix. Changing a model can change cache reuse.

## Known Limitations and Deferred Work

- Cross-runtime context transfer requires a backend that supports it. Missing usage metrics remain absent.

### Dev Note

Tests use synthetic catalogs and Session facts.
