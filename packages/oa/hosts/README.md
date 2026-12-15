---
description: "Host list and host identity for OpenAtelier."
kind: "package-reference"
---

# @openatelier/hosts

English | [中文](README.zh.md)

## Summary

This private plugin will publish the hosts a window can reach. `./types` holds the host id types shared by Host and browser programs, and `./client/contract` declares `ctx.hosts`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Import `HostId` from `@openatelier/hosts/types` in Host code and from `./client/contract` in browser code. Inject `hosts` to read `ctx.hosts.local` and `ctx.hosts.list`.

## Understand the implementation

Both halves are empty skeletons. The Host half will issue the local host id; the browser half will provide the service once that id is known.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The plugin registers nothing yet; its behavior arrives with the canvas work.

### Dev Note

The package is private and is not published.
