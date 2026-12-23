---
description: "Goal surface for the Web GUI: the service that hands a Session's goal, its activation, and pause, resume, and clear to whoever draws it, and the /goal command bubble; for maintainers of the goal experience."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-goal

English | [中文](README.zh.md)

## Summary

The Web GUI goal surface provides `ctx.uiGoal`, which hands each Session's durable goal, its process-local activation, and the pause, resume, and clear mutations to an interface that draws them; this package draws no goal itself. It displays durable `/goal` runs as `Command input` bubbles so commands from users or the model remain visible after reload. Goal creation and editing remain with the `/goal` command. Shipped Web presets other than `minimal` make `/goal` available to agents.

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

Mount this plugin alongside `ui-conversation` and the goal domain package, and read `ctx.uiGoal.controlsOf(sessionId)` for a Session the Client holds. `goal` is the durable projection, `undefined` while it loads and `null` without a goal. `activation` tells whether this Host process goes on with the goal by itself, matched to one goal revision; it reads the Host only while something subscribes. `pause`, `resume`, and `clear` settle with the Remote result.

### The command-input bubble

Each durable `/goal` run projects as a right-aligned user-style bubble labeled `Command input` (or `指令输入`), rendered before the generic command result row; the leading `/goal` token renders as a command reference chip in the code face through the shared `conversation.user.text` Factory and the Goal-owned `command` renderer, using the executed token range in `facts.commands`, and the objective stays plain body text. It carries no timestamp, copy, or branch actions, and reloading reconstructs it from the run.

### Failures

A rejected mutation settles with the Remote error for the caller to show. Without a current goal a mutation settles as `no-current-goal` and sends nothing. `controlsOf` throws for a Session the Client does not hold.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The durable goal is the `goal` projection (seeded by the history tail page and updated by `session/projection` frames). The activation source starts only while something observes it, reads `ctx.remote.goals.get`, subscribes to `goal/activation-changed`, and refreshes on running-state or connection resets. Live-event epochs invalidate in-flight reads, so a stale HTTP result cannot overwrite a newer activation edge; running refreshes retain the last known activation until the read resolves. Each mutation reads the CAS ref from the session's current projected value at call time, and the RPC's compare-and-set is the staleness guard. The command-input projection is a separate Conversation Definition that builds a `command-input` Chat Node before the generic command result Node; it never creates `user/message` or a model turn.

Activation reads hold a temporary `goalActivation` Client reference and send `goals.get` only after that Session's initial history open succeeds. A stale binding or failed open sends no RPC. Rejected reads are logged without changing the projected goal or last known activation; the temporary reference is released when the read settles.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the goal surface is not enough. They move from the browser half to the goal domain and the conversation it belongs to.

- [dsh-goal](../../goal/goal/README.md) — the goal domain, projection, and `/goal` command this surface reads and mutates.
- [ui-conversation](../ui-conversation/README.md) — owns the conversation and the composer.
- [Client package map](../README.md) — adjacent browser UI packages.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `goals/pause`, `goals/resume`, and `goals/clear` mutations it routes; the host GoalService owns the model-visible goal context message those mutations queue.

#### KV Cache effect

None unless the queued goal context is admitted. An admitted context extends the history tail like any other message; an insertion discarded before admission does not affect the cache.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define the current goal surface. They are current package constraints, not a goal-domain comparison or a task backlog.

- **Preset-independent host state** — switching an active session to `minimal` leaves its host-owned goal intact. `/goal` and goal tools disappear, while the controls can still pause, resume, or clear the goal.
- **No round-budget control** — the controls cannot raise `maxGoalRounds`. Resuming a goal that used every round, such as one blocked by its round limit, fails; ask the agent to raise the goal's round limit first.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
