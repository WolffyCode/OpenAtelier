---
description: "Embedded DSH conversation content for the OpenAtelier conversation component."
kind: "package-reference"
---

# @openatelier/chat-content-embedded

English | [中文](README.zh.md)

## Summary

The browser plugin renders local DSH Sessions inside conversation cards.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Convert ids only with `toOaSessionId` and `toDshSessionId`; never assert one brand as the other. Projects that use them reference `tsconfig.ids.json`, not the browser project.

## Understand the implementation

The mounted body retains the conversation facet. The first-screen Workspace picker obtains the destination reference before moving the draft. A superseded selection cannot replace the target. Keyboard focus follows explicit canvas requests once the binding is ready.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- This provider handles local Sessions only. Remote hosts require a separate provider.

### Dev Note

The package is private and is not published.
