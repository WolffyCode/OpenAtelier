---
description: "OpenAtelier agent directory."
kind: "package-reference"
---

# @openatelier/agent-directory

English | [中文](README.zh.md)

## Summary

The Host lists the configured agents, assigns Session references and routes actions to the provider that owns each Session.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The deployment supplies the local identity through `ctx.oaHostSource`, the workspace registry, the credential store and Typert. Set `OA_DATA_ROOT` to the private desktop root.

`agents` in the configuration names the agents users can choose, in order, each with its id, label and icon. A provider's registration only says which of them it runs: one without a provider is listed as `not-connected`, one with `enabled: false` is not listed, and a registered agent missing from the configuration is ignored. Sessions of an agent that is off or has no provider stay listed and readable from the index, without actions, and `problem` says why.

The Host uses `ctx.oaAgentDirectory` to group the services. Register a provider through `ctx.oaProviderRegistry` with `ctx.effect(() => ctx.oaProviderRegistry.register(provider))`. The embedded view checks ownership through `ctx.oaEmbeddedClaim`.

Clients mount `@openatelier/agent-directory/remote`. Use `ctx.oaAgentCatalog` for discovery, `ctx.oaSessionIndex` for Session summaries and actions, and `ctx.oaConversation` for creation and public conversations. `ctx.oaAgentExtensions` manages the agent plugins, MCP servers and instructions Sessions carry. A provider resolves what a Session carries through `ctx.oaSessionResources`. `@openatelier/agent-directory/parsing` reads settings files whose shape is not known, and `@openatelier/agent-directory/plugin-package` reads a plugin.

## Understand the implementation

The Host records a child’s parent in the Session index and a message’s sender in the queue and delivery journal. Clients cannot supply either field. Archiving a parent stops active descendants and blocks sends down the tree until restoration. Detaching a child stops its turn and removes its parent link, keeping the same Session, history and descendants.

The directory reserves each create or send operation on disk before dispatch. A retry must carry the same operation id and input. The index stores Session summaries, bindings, input digests and receipts under `oa/contract`. A lost delivery acknowledgement remains unknown until the same message appears in the conversation. Closing a reader never resends the prompt.

The Host serializes sends per Session through receipt persistence. If delivery is unknown, a different operation gets `oa/busy` even after the provider registers again or the Host restarts. An explicit retry with the same operation id and input hands the original message id to the provider for receipt reconciliation. The directory never retries on its own. `reconcile` asks the provider without sending again: a message that arrived is confirmed, one that did not is forgotten and frees the Session, and one that may still be on its way stays unknown. A first-attempt `busy` from Paseo means preflight refused delivery. The directory removes the reservation, so the same operation can run again and other operations can proceed. On retry, `busy` leaves the original receipt unknown. Other preflight rejections reach the caller without releasing the Session. A matching user message or receipt confirms delivery even after an earlier rejection.

Each provider has its own first-frame deadline. A slow agent stays loading. Its cached Sessions remain listed as unreachable until the provider recovers. Creation waits for discovery and login checks to settle. Session observations without a claimed id cannot introduce a binding. Removing a provider interrupts its conversation readers with `oa/offline`.

Some agents run the hooks and MCP servers a directory brings without asking when a program drives them. A provider of such an agent reports what would run. Creation there fails as `oa/untrusted`, before the provider starts anything, until the user trusts the directory. The decision is stored with the index under the directory's real path. It covers the directories below it, except below the home directory and the root. The answer about a directory says which agent it is about and from which directories that agent takes files there (`shown`), and the decision brings it back. The index keeps those directories for that agent. By then the agent must not take files from more of them than were shown, or the decision is refused as `oa/stale` and the user is to be asked anew. Any other agent is trusted in the directory and below as well, and asks once it would take files from one above. When an agent would take files from a directory above that its user was not shown, the trust does not cover it; when it takes fewer, nothing changes. The same holds before each later start of a Session, whose message then fails as `oa/untrusted`. A directory the user already trusted in the agent itself counts too, as long as the agent takes nothing from above it. The Session then starts in that real path. Every further directory of a Session needs the same trust, and the root, the home directory and what holds it are never taken, since an agent would get everything the user has.

`image` gives the content of an image a conversation showed: in a message, a reply or the queue. The directory notes their addresses as the frames pass, reads only those, and only what is an image by its content. An image link the queue gave can be sent again as it is.

Agents load plugins only from the Host's own copies under `oa/plugins` in the data root (`src/plugin-copies.ts`). A package is first copied aside and read for the user. The list has everything an agent runs from it: hooks, MCP servers, language servers, monitors, the commands inside its commands and skills, the programs under `bin/`, and the tools a command or skill may use without asking. For each it says which values it is given by name and which variables of the agent's environment go into them, with those marked that by their name hold a key. That environment holds the key of the Session's connection, and whatever a plugin runs can read all of it. Adding the package takes the fingerprint of what was shown, which covers every file, and keeps that copy. What happens to the source afterwards changes nothing for a Session. The user is only told that it holds something else, and adding it again replaces the copy after the same review. A package is refused when it cannot be read in full, has a link that leaves it, holds more than 20,000 files or 200 MB, or has the name of another plugin. The `.git` directory at its top is left out. A copy nobody needs is removed when the Host starts a day after it was first found so, since an agent may outlive the Host for a while. Whether a source holds something else is looked up once, as a reader begins to follow.

A Session may continue another one (`origin`). Its own agent must offer `fork` on that Session, another agent `carry-in`, and the index keeps where the new Session came from. The provider keeps the earlier conversation under `oa/earlier` until the first message takes it along (`EarlierConversations`). It is dropped when the creation is refused, when the Session is gone, and, for what an earlier run of the Host left, once a provider lists its Sessions. Sessions an agent made elsewhere are listed by its provider. One is taken over like a creation, with the same retry by operation id, and only in a directory the user trusts.

A plugin or MCP server that is turned off cannot be chosen for a Session, and a Session created with it before does not get it the next time its agent starts. An agent that runs keeps it until then. The instructions are the user's current ones at each start of an agent, in every Session.

The extensions are stored in `oa/contract/extensions.json`, the secrets of MCP servers in the credential store alone. A new Session settles the ids it carries: the ones chosen, or everything enabled the agent can take. The provider keeps the ids and asks what they stand for before each start of the agent.

Before retrying an unconfirmed creation, the Host requests a fresh Session baseline from the original installation. A later matching Session claim supersedes an earlier creation rejection. Cancellation leaves the result unconfirmed. After fixing the cause of a rejection, retry with the same operation id and input first. Use a new id only if a terminal rejection is replayed. Prompt and title text keep their whitespace. Blank text and NUL characters are invalid.

Unexpected provider errors and index storage failures retain their cause on the Host. Diagnostics record only the provider, operation and error category. Expected cancellation during disposal is silent.

For a provider with `configure`, the Host persists the actual binding as `bound` before asking for model and mode selection. An early baseline can confirm identity but cannot publish a ready Session. The Host checks both the returned identity and the requested values. On failure the error carries `stage: 'configure'` and `retryable: true`. Retry with the same operation id to resume configuration without another creation, including after restart. Only a confirmed rejection without a created Session enters the failure cache.

## Model Experience

None, as the directory routes user requests without composing model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The protocol is ahead of the implementation. Methods and fields without a capability behind them reject with `oa/unsupported`.
- A provider with embedded presentation owns its conversation. Public conversation calls return `oa/unsupported` for these Sessions.
- The Host waits up to `writerWaitMs` for the previous writer to release the lock (8 seconds by default). A lock left by a crash is taken over, also when another process has its PID by then. When the index is damaged, the one before its last change is used and the damaged one is kept beside it under the time it was found. Without a sound one startup is blocked and both remain intact. An index that another version wrote is not damaged: startup is blocked and it stays as it is.
- Operation records have no expiry. The index stores SHA-256 digests rather than prompt bodies. A reader of the private file can still guess short prompts by comparing digests.

### Dev Note

Use `ctx.oaEmbeddedClaim.resolve` to check presentation. The Host resolves the full Session reference and never derives ownership from a title or id prefix.

Generate the Host descriptors with `pnpm run typecheck` before running the Gateway client test.

`tests/deployment.e2e.ts` starts the built Host with the released private daemon, so it belongs to `pnpm run test:e2e`. Run `pnpm run build` first, then `pnpm run test:e2e packages/oa/agent-directory/`.
