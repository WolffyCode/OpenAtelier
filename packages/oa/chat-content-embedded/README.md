---
description: "Embedded DSH conversation content for the OpenAtelier conversation component."
kind: "package-reference"
---

# @openatelier/chat-content-embedded

English | [中文](README.zh.md)

## Summary

This private browser plugin will render a DSH Session inside a conversation component. `./session-ids` is the single conversion point between DSH Session ids and OA Session ids.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Convert ids only with `toOaSessionId` and `toDshSessionId`; never assert one brand as the other. Projects that use them reference `tsconfig.ids.json`, not the browser project.

## Understand the implementation

`session-ids.ts` compiles as its own project so the chat component can reference it without a reference cycle. The browser half is an empty skeleton plus a type consumer of the content contract.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The plugin registers nothing yet; its behavior arrives with the canvas work.

### Dev Note

The package is private and is not published.
