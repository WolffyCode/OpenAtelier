---
description: "Host list and host identity for OpenAtelier."
kind: "package-reference"
---

# @openatelier/hosts

English | [中文](README.zh.md)

## Summary

This private plugin publishes the connected host. `./types` holds the host id types shared by Host and browser programs, and `./client/contract` declares `ctx.hosts`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.hosts` for the local host identity and the list of reachable hosts. Its public types live in `./client/contract`.

Import `HostId` from `@openatelier/hosts/types` in Host code and from `./client/contract` in browser code. Inject `hosts` to read `ctx.hosts.local` and `ctx.hosts.list`.

## Understand the implementation

The Host requires an absolute `OA_DATA_ROOT`. On first use it saves a random UUID and the machine name in `<OA_DATA_ROOT>/oa/host.json` under a file lock. It writes atomically and moves invalid files to `host.json.bak-<timestamp>` before replacement. Removing the file while the Host is stopped creates a new identity on the next start.

`ctx.localHostIdentity.describe()` returns this identity to the connected browser over Typert. The browser publishes one online local entry after a successful reply and removes it on disposal. A failed read prevents activation.

## Model Experience

None, as the host identity is not included in model requests.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Only the connected host is listed.

### Dev Note

The package is private and is not published.
