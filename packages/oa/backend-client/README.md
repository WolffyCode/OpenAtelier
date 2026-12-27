---
description: "The OpenAtelier backend service for plugins of the interface."
kind: "package-reference"
---

# @openatelier/backend-client

English | [中文](README.zh.md)

## Summary

This private browser plugin gives the interface and its plugins the backend service, addressed by computer.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Take types from [`backend-contract`](../backend-contract/README.md). Plugins of the interface use this package for calls and never a Paseo package.

### A backend for tests

`@openatelier/backend-client/testing` plays the backend. Hand `fake.backend` to the code under test where it expects `ctx.oaBackend`.

| On the fake | What it does |
|---|---|
| `answer(name, answer)` | Sets what a call answers. The answer may throw, or return a promise the test settles later. A call without one rejects and names itself. |
| `requests(name)` | What the call was made with, oldest first. |
| `answerWatch(name, snapshot)` | Sets the state a subscription yields as it opens and after each reconnection. |
| `watches(name)` | The subscriptions opened, each with `snapshot`, `update` and `fail`. |
| `losePaseo()`, `restorePaseo()` | Waiting calls reject with `outcome: 'unknown'`, new ones without it. Subscriptions stay, and yield their state again afterwards. |
| `loseBackend()` | Waiting calls reject with `outcome: 'unknown'`, and every subscription fails. |
| `goOffline(status)` | Calls and subscriptions fail with `oa/kernel-offline`. |

`agentSnapshot`, `timelinePage` and `timelineRow` make valid Paseo values from the fields that matter, and `createBackendError` an error with its fields.

<a id="understand-the-implementation"></a>
## Understand the implementation

The methods come from the interface table, so a new row needs no code here.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The plugin provides nothing yet, and no profile mounts it.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
