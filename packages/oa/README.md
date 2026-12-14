---
description: "Private desktop identity and branding packages for OpenAtelier."
kind: "package-group"
---

# OpenAtelier

English | [中文](README.zh.md)

## Summary

The OpenAtelier desktop build uses private packages for application identity and browser presentation. The [Web client](../../docs/subsystems/web-client.md) loads the brand plugin from the desktop profile.

## Table of Contents

- [Packages](#packages)
- [Dev Note](#dev-note)

## Packages

| Package | Role |
|---|---|
| [`identity`](identity/README.md) | Resolves channel names, data roots and the Host environment. |
| [`ui-brand`](ui-brand/README.md) | Supplies the sidebar and blank conversation artwork and product copy. |

## Dev Note

Both packages ship with the desktop application and remain private.
