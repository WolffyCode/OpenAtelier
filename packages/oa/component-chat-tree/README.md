---
description: "Workspace and conversation browser for OpenAtelier canvas tabs."
kind: "package-reference"
---

# @openatelier/component-chat-tree

English | [中文](README.zh.md)

## Summary

This browser plugin lists workspaces and conversations in a canvas tab.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Choose **Agent conversation tree** in a new card or tab. Expand a workspace and select a conversation to open it on the canvas.

## Understand the implementation

The `openatelier.chat-tree` component hosts `sidebar.workspaces` in the expanded layout. The workspace plugin supplies the browser and its menus. The chat component handles navigation and finds existing tabs.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The tab uses native list scrolling. The surrounding sidebar navigation is absent.

### Dev Note

The package is private and is not published.
