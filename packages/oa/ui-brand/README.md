---
description: "Display the OpenAtelier desktop name and localize product copy."
kind: "package-reference"
---

# @openatelier/ui-brand

English | [中文](README.zh.md)

## Summary

This private browser plugin displays the product name in the desktop sidebar and replaces the blank conversation artwork. It registers the desktop copy rules with the locale service.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Set `DSH_CLIENT_PRODUCT_NAME` at build time. The desktop profile loads this plugin and disables the official artwork. Both local and official builds use the same slots.

## Understand the implementation

The Host entry loads no services. The browser fills the sidebar mark and name, the conversation mark and a frame that passes through its children. Disposing the plugin removes the rules and all four occupants.

## Model Experience

None, as the plugin only changes browser copy and artwork.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The preview notice has English and Chinese copy. Other languages use the ordinary product name substitution.

### Dev Note

Run `pnpm run gen-client-catalog` after changing slots.
