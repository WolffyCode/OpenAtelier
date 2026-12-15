---
description: "Private identity, branding and protocol packages for OpenAtelier."
kind: "package-group"
---

# OpenAtelier

English | [中文](README.zh.md)

## Summary

The OpenAtelier desktop build uses private packages for application identity, browser presentation and agent protocol types. The [Web client](../../docs/subsystems/web-client.md) loads the brand plugin from the desktop profile.

## Table of Contents

- [Packages](#packages)
- [Dev Note](#dev-note)

## Packages

| Package | Role |
|---|---|
| [`agent-contracts`](agent-contracts/README.md) | Declares the identifier types of the agent protocol. |
| [`identity`](identity/README.md) | Resolves channel names, data roots and the Host environment. |
| [`ui-brand`](ui-brand/README.md) | Supplies the sidebar and blank conversation artwork and product copy. |

## Dev Note

All packages remain private. `identity` and `ui-brand` ship with the desktop application; `agent-contracts` has types only and ships nothing.
