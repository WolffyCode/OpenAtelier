---
description: "Session feedback: the `feedback/record` event, the `sessionFeedback` Host Remote, and the fixed category taxonomy; for maintainers choosing, composing, or debugging feedback capture."
kind: "package-reference"
---

# @deepseek-ai/dsh-command-feedback

English | [中文](README.zh.md)

## Summary

`dsh-command-feedback` records what a person thinks of a session. A host integration passes a category and an optional description to the `sessionFeedback` Host Remote or to `recordFeedback`. Recording is immediate and never starts model work: the model neither sees the remark nor is interrupted by it. The package also owns the fixed category taxonomy both kinds of feedback file under. No shipped interface collects feedback and no shipped bundle mounts this plugin; the Python SDK runtime carries it for compositions that add it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the Session store and this plugin, then record a remark through `ctx.sessionFeedback.record`, or call `recordFeedback` with a live Session. The Session store is what the Remote resolves live Sessions from:

```yaml
- id: session
  name: '@deepseek-ai/dsh-session-store'
- id: command-feedback
  name: '@deepseek-ai/dsh-command-feedback'
```

Surrounding whitespace is trimmed, but the remark is otherwise kept exactly as written: no truncation, case folding, or command parsing. Each call records its own entry; nothing is merged or replaced.

<a id="categories"></a>
### Categories

| Category id | Meaning |
|---|---|
| `task-result` | The outcome of the task |
| `instruction-following` | Understanding and following instructions |
| `product-interaction` | Product features and interaction |
| `service-stability` | Stability and speed |
| `resource-cost` | Resource usage and cost |
| `security-privacy-permission` | Security, privacy, and permissions |
| `other` | Anything else |

The ids are durable log vocabulary shared with per-message feedback; each surface owns its localized labels.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The remark is one append-only fact in the session log, owned by the event rather than by the trigger that produced it: feedback can arrive from any integration, so the fact must not depend on one of them. The remark text exists in exactly one place in the log, and the event never surfaces to the model.

### How a remark is recorded

The producer trims the text, records blank text as absent, and writes one event into the session log even when the entry carries neither text nor category. The `sessionFeedback.record` Remote resolves the live Session by id and calls that producer, answering `session-not-found` when no live owner carries the id. Neither path starts model work. The write is eager but not flushed: the result means the entry reached the log, not the disk. The exact producer contract lives in [`src/index.ts`](src/index.ts); the event payload, the taxonomy, and the Remote vocabulary live in [`src/types.ts`](src/types.ts).

Sessions recorded by earlier versions can hold `feedback/record` events and `/feedback` command rows. The event type stays declared here so that those Sessions still open.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `recordFeedback` producer and the `sessionFeedback` Remote service |
| [`src/types.ts`](src/types.ts) | `feedback/record` event declaration, the category taxonomy, and the Remote request and result types |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They cover the persistence facts this capture path relies on.

- [Session persistence subsystem](../../../docs/subsystems/persistence.md) — how appended events become durable and what a flush barrier means.
- [Feedback package map](../README.md) — where log-only capture sits next to per-message feedback.

-----

<a id="model-experience"></a>
## Model Experience

### Session feedback

#### What the model sees

Nothing. The `feedback/record` event is log-only and carries no `surfaceOp`, so it never reaches the ordered surface, `deriveMessages()`, or a system prompt. Recording feedback during a turn does not change that turn's remaining requests.

#### Token effect

Zero direct token effect. A recorded entry adds no model tokens, in the recording turn or any later one.

#### KV Cache effect

Independent of the model request path. Recording appends to the session log only, leaving an already-reusable request prefix untouched. Nothing this package contributes can invalidate cache reuse.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define where session feedback is a poor fit or behaves differently than a user might expect. They are current package constraints, not a task backlog.

- **No feedback retrieval or management surface** — there is no retrieval, aggregation, or model-facing tool for `feedback/record`.
- **Category and text only** — an entry carries at most one category and one free-text string, with no severity or referenced-event link.
- **Live Sessions only through the Remote** — `sessionFeedback.record` answers `session-not-found` for a Session no live owner carries.
- **No amend or withdraw** — the session log is append-only and this package adds no tombstone, so a mistaken entry stays recorded and can only be superseded by a later one.
- **No explicit durability barrier** — the result follows the append, not a flush, so an entry recorded immediately before a crash can be lost with any other unflushed tail. A consumer that needs a barrier awaits `ctx.sessions.flush(session)`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers; it is explicitly non-authoritative. Shipped behavior, limits, and rationale live in the sections above and the package code.

- A retrieval surface remains the open direction behind the first limitation; nothing in the current contract reserves a format for it.

</details>
