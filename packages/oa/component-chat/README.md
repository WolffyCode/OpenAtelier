---
description: "Conversation component for OpenAtelier canvas cards."
kind: "package-reference"
---

# @openatelier/component-chat

English | [中文](README.zh.md)

## Summary

This private browser plugin will register the `openatelier.chat` component kind. `./client/contract` declares its state, the conversation target registry and the content provider registry.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

A package that adds a conversation target kind merges it into `ConversationTargetMap` and registers it through `ctx.chatComponent.registerTargetType`. A content provider registers through `registerContentProvider` and renders `oa.chat.content` under its id.

## Understand the implementation

The plugin is an empty skeleton. The tests hold a sample plugin written against the contracts and the uses the contracts must reject.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The plugin registers nothing yet; its behavior arrives with the canvas work.

### Dev Note

The package is private and is not published.
