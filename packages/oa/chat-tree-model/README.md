---
description: "Conversation directory for a canvas tab."
kind: "package-reference"
---

# @openatelier/chat-tree-model

English | [中文](README.zh.md)

## Summary

One shared catalog supplies sessions and workspace membership. Each tree owns its project list, folding and display preferences.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Create a model with `createTreeModel(ports)`. Subscribe to its snapshot, request visible rows and dispatch commands. The host saves `TreeState` through the canvas component.

## Understand the implementation

The forest gives each session one owning parent. References never add activity. Rootless cycles have a stable anchor and the traversal stops after 32 levels. Pin order belongs to the catalog.

## Model Experience

None, as the directory reads session metadata without contributing model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- This release exposes root conversations. Nested display and bulk actions are deferred.

### Dev Note

Closing a view detaches its listeners. The component owner disposes the model.
