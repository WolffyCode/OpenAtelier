---
description: "Client state for scheduled conversations and heartbeats."
kind: "package-reference"
---

# @openatelier/schedules

English | [中文](README.zh.md)

## Summary

One computer's schedule list follows connection and conversation changes. The same list supplies heartbeats for existing conversations.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Call `createScheduleStore(host, directory, signal)` with the backend and conversation directory of one computer. Subscribe to its snapshots. Call `refresh()` when opening the list, `foreground()` on focus and `showing(ids)` with the visible schedules. Aborting the signal closes the store.

## Understand the implementation

`run` takes a schedule method and its arguments. Pause, resume and delete appear immediately and revert on failure. A manual run waits for the host. The store blocks concurrent changes to the same schedule, keeps the last list on a failed refresh and never resends an uncertain creation.

## Model Experience

None, as the store passes the submitted schedule fields to the backend without composing model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Schedule changes have no dedicated push stream. Refreshes follow conversation activity, local operations, reconnections, focus and visible run times.

### Dev Note

The host remains responsible for running schedules when no window is open.
