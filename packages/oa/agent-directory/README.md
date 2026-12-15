---
description: "OpenAtelier agent directory."
kind: "package-reference"
---

# @openatelier/agent-directory

English | [中文](README.zh.md)

## Summary

The Host lists available agents, assigns Session references and routes actions to the provider that owns each Session.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The deployment supplies the local identity through `ctx.oaHostSource`, the workspace registry and Typert. Set `OA_DATA_ROOT` to the private desktop root.

The Host uses `ctx.oaAgentDirectory` to group the services. Register a provider through `ctx.oaProviderRegistry` with `ctx.effect(() => ctx.oaProviderRegistry.register(provider))`. The embedded view checks ownership through `ctx.oaEmbeddedClaim`.

Clients mount `@openatelier/agent-directory/remote`. Use `ctx.oaAgentCatalog` for discovery, `ctx.oaSessionIndex` for Session summaries and actions, and `ctx.oaConversation` for creation and public conversations.

## Understand the implementation

The directory reserves each create or send operation on disk before dispatch. A retry must carry the same operation id and input. The index stores Session summaries, bindings, input digests and receipts under `oa/contract`. A lost delivery acknowledgement remains unknown until the same message appears in the conversation. Closing a reader never resends the prompt.

The Host serializes sends per Session through receipt persistence. Other Sessions can send independently. Concurrent retries of the same operation share one result. A `busy` response after dispatch may precede the timeline update. The directory treats it as `unknown-result`, returns a receipt with status `unknown` and never resends automatically. A matching user message can confirm delivery.

## Model Experience

None, as the directory routes user requests without composing model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A provider with embedded presentation owns its conversation. Public conversation calls return `oa/unsupported` for these Sessions.

### Dev Note

Use `ctx.oaEmbeddedClaim.resolve` to check presentation. The Host resolves the full Session reference and never derives ownership from a title or id prefix.

Generate the Host descriptors with `pnpm run typecheck` before running the Gateway client test.
