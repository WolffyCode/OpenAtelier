---
description: "Types of the OpenAtelier backend service."
kind: "package-reference"
---

# @openatelier/backend-contract

English | [中文](README.zh.md)

## Summary

The types that the interface, plugins and the `oa` command share with the backend service, with the interface table and the few functions that both sides need.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Import from `@openatelier/backend-contract` with `import type`. Paseo's own types come from here under Paseo's own names, as only the backend and `oa` may depend on Paseo.

| For | Types |
|---|---|
| Every call | `Backend`, `HostBackend`, `Watch` |
| Rows of a conversation | `AgentTimelineItem`, `ToolCallTimelineItem`, `AgentStreamMessage`, `FetchAgentTimelinePayload` |
| Sending and creating | `SendMessageOptions`, `AgentMessageReceipt`, `CreateAgentRequestOptions`, `SwitchAgentProviderOptions` |
| Approvals and questions | `AgentPermissionRequest`, `AgentPermissionAction`, `AgentPermissionResponse` |
| The queue | `AgentQueueItem`, `AgentQueueWithdrawResult`, `AgentQueuePromoteResult` |
| Failed calls | `BackendError`, `BackendErrorCode` |
| The connection | `KernelStatus` |
| Plugins of the backend | `BeforeCreate`, `BeforeSend` |

The types that cross to the backend are also in `@openatelier/backend-contract/types`, which holds no values.

`getParentAddressFromLabels` reads which conversation opened an agent from its labels, and `getOpenAgentTabLabel` whether it asked to be shown. Both are Paseo's own (`agent-labels.ts`).

Use `proseWithoutKeys` for error messages and `withoutKeys` for commands and addresses in settings. Both replace secrets with `masked` without reading files. Do not apply them to conversation content or tool output.

An environment value of a provider that reads `MASKED_ENV` is set and hidden. Hand it back unchanged to keep the value.

<a id="understand-the-implementation"></a>
## Understand the implementation

`paseo.ts` only passes types on, so a new Paseo release shows as a compile error where a field is used. `rows.ts` is the interface table: `pass` and `watch` name a method of the official client, and `adapt` gives a reason for a function of our own. `calls.ts` derives every call from it, with the parameters and results of the official method, less functions and signals, which cannot leave the process. The calls that Paseo has no method for are in `OwnCalls`. `omitted.ts` names every method of the official client that no row carries, with the reason. A test fails when a method is in neither, so a new Paseo release shows what it added.

A `BackendError` is rebuilt in the caller's process with every field that JSON can hold. Tell errors apart by their fields, not with `instanceof`. With `outcome: 'unknown'` the request may have arrived, so it is not sent again by itself.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- `HostId` is declared here and in `@openatelier/hosts/types` with the same brand.

<a id="dev-note"></a>
### Dev Note

Every import of a Paseo package is type-only. A value goes here only when the backend and its callers both need it.
