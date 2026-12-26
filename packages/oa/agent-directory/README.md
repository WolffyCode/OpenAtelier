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

`agents` in the configuration names the agents users can choose, in order, each with its id, label and icon. A provider's registration only says which of them it runs: one without a provider is listed as `not-connected`, and a registered agent missing from the configuration is ignored. `standings` says by id which ones the user turned off or removed, and a change of it applies at once: one that is `off` is `unlisted`, so no new Session starts on it while the ones it has go on; one that is `removed` is marked so, and its Sessions can only be read, archived and gone on from with another agent. `formerSuppliers` keeps by agent and id what the connections the user removed were called, and each agent is told with its own, so that a Session can still name the one it was on. Sessions of an agent without a provider stay listed and readable from the index, without actions. In both cases `problem` says why.

The Host uses `ctx.oaAgentDirectory` to group the services. Register a provider through `ctx.oaProviderRegistry` with `ctx.effect(() => ctx.oaProviderRegistry.register(provider))`.

Clients mount `@openatelier/agent-directory/remote`. Use `ctx.oaAgentCatalog` for discovery, `ctx.oaSessionIndex` for Session summaries and actions, and `ctx.oaConversation` for creation and public conversations. `ctx.oaAgentExtensions` manages the agent plugins, MCP servers and instructions Sessions carry. `ctx.oaAgentRoles` manages agent roles and which CLI, model provider or directory begins with which. The Host reads them through `ctx.oaRoleLibrary`, and `@openatelier/agent-directory/role-choice` decides between them. A provider resolves what a Session carries through `ctx.oaSessionResources`. `@openatelier/agent-directory/parsing` reads settings files whose shape is not known, and `@openatelier/agent-directory/plugin-package` reads a plugin.

## Understand the implementation

Which Session opened another one is what the provider says of it (`nativeParent`). The directory finds that Session in its index, whichever is told of first and also when another provider has it, and takes the link back when the provider names none any more. Detaching a Session is left to its provider, and nothing is stopped for it. A provider may put away what is under a Session along with it. Such a Session is told with `isArchivedAlong`. Restoring the one above restores those that were put away at the same time (`archivedAt`), and detaching it brings it back as well. A row of a conversation names other agents by the provider's ids; the directory puts their Sessions in place of them.

The directory reserves each create or send operation on disk before dispatch. A retry must carry the same operation id and input. The index stores Session summaries, bindings, input digests and receipts under `oa/contract`. A lost delivery acknowledgement remains unknown until the same message appears in the conversation. Closing a reader never resends the prompt.

A message can name where the conversation goes on (`to`): another agent of the same daemon, or another of its connections. The Session keeps its id, its binding goes to the other provider, and an open window gets a new baseline from there. Every move adds a segment, which tells late news from the provider it left, so that never takes the binding back. Such a message does not join a running turn. It can only wait, in the queue of the agent's daemon and with its destination, and the conversation moves when its turn has come. The directory keeps no queue: it passes on what is sent, taken back (`withdraw`) and sent ahead of its turn (`promote`). Usage is read one segment at a time (`usage.calls`): an earlier one by its own agent, from the ids and the place the index keeps, which the interface is not told.

The Host serializes sends per Session through receipt persistence. If delivery is unknown, a different operation gets `oa/busy` even after the provider registers again or the Host restarts. An explicit retry with the same operation id and input hands the original message id to the provider for receipt reconciliation. The directory never retries on its own. `reconcile` asks the provider without sending again: a message that arrived is confirmed, one that did not is forgotten and frees the Session, and one that may still be on its way stays unknown. A first-attempt `busy` from Paseo means preflight refused delivery. The directory removes the reservation, so the same operation can run again and other operations can proceed. On retry, `busy` leaves the original receipt unknown. Other preflight rejections reach the caller without releasing the Session. A matching user message or receipt confirms delivery even after an earlier rejection.

Each provider has its own first-frame deadline. A slow agent stays loading. Its cached Sessions remain listed as unreachable until the provider recovers. Creation waits for discovery to settle. Session observations without a claimed id cannot introduce a binding. Removing a provider interrupts its conversation readers with `oa/offline`.

Host plugins read the model calls of a Session with `usage.calls`, going on from the mark of the last reading. The directory only routes the request to the provider and keeps nothing of it.

A Session starts in the real path of its directory, wherever a link points by then, and nothing is asked about the directory first: the agent runs the hooks and MCP servers it brings, as it does in its own terminal. The same holds for every further directory of a Session, but the root, the home directory and what holds it are never taken, since an agent would get everything the user has.

`image` gives the content of an image a conversation showed: in a message, a reply or the queue. The directory notes their addresses as the frames pass, reads only those, and only what is an image by its content. An image link the queue gave can be sent again as it is.

Agents load plugins only from the Host's own copies under `oa/plugins` in the data root (`src/plugin-copies.ts`). A package is first copied aside and read for the user. The list has everything an agent runs from it: hooks, MCP servers, language servers, monitors, the commands inside its commands and skills, the programs under `bin/`, and the tools a command or skill may use without asking. For each it says which values it is given by name and which variables of the agent's environment go into them, with those marked that by their name hold a key. That environment holds the key of the Session's connection, and whatever a plugin runs can read all of it. Adding the package takes the fingerprint of what was shown, which covers every file, and keeps that copy. What happens to the source afterwards changes nothing for a Session. The user is only told that it holds something else, and adding it again replaces the copy after the same review. A package is refused when it cannot be read in full, has a link that leaves it, holds more than 20,000 files or 200 MB, or has the name of another plugin. The `.git` directory at its top is left out. A copy nobody needs is removed when the Host starts a day after it was first found so, since an agent may outlive the Host for a while. Whether a source holds something else is looked up once, as a reader begins to follow.

What a user adds starts turned off. Single skills, folders with a `SKILL.md`, are copied to `oa/skills/<name>` under the same rules as packages. No provider gives them to an agent yet, and one that does will set `inputs.skills`. A package may describe itself in `.claude-plugin/plugin.json` or `.codex-plugin/plugin.json`. Whoever fetches from a market hands packages, skills and servers over through the Host service `ctx.oaExtensionLibrary`. The entry keeps where it came from. A newer version that runs, reaches or allows something else is given back with its fingerprint instead of being taken. An MCP server that lacks a value it asks for reaches no agent until `fillMcpServer` gave it.

A Session may continue another one (`origin`). Its own agent must offer `fork` on that Session, another agent `carry-in`, and the index keeps where the new Session came from. The provider keeps the earlier conversation under `oa/earlier` until the first message takes it along (`EarlierConversations`). It is dropped when the creation is refused, when the Session is gone, and, for what an earlier run of the Host left, once a provider lists its Sessions. Sessions an agent made elsewhere are listed by its provider. One is taken over like a creation, with the same retry by operation id.

A plugin or MCP server that is turned off cannot be chosen for a Session, and a Session created with it before does not get it the next time its agent starts. An agent that runs keeps it until then. The instructions are the user's current ones at each start of an agent, in every Session.

An agent role is a named set of a system prompt, skills, MCP servers and plugins (`src/roles.ts`). One of them is always the default, which cannot be removed until another takes its place. The application comes with one role, whose texts are kept in every language of the interface until the user saves it (`src/first-role.ts`). What is removed from the Host leaves every role in the same write. No agent is given a role yet, so changing one changes no Session.

The extensions and roles are stored in `oa/contract/extensions.json`, the secrets of MCP servers in the credential store alone. `ExtensionState` gives the absolute path of every copy (`directory`), and in `places` the directories the copies go to and that file, so no client puts a path together. A new Session settles the ids it carries: the ones chosen, or everything enabled the agent can take. The provider keeps the ids and asks what they stand for before each start of the agent.

Before retrying an unconfirmed creation, the Host requests a fresh Session baseline from the original installation. A later matching Session claim supersedes an earlier creation rejection. Cancellation leaves the result unconfirmed. After fixing the cause of a rejection, retry with the same operation id and input first. Use a new id only if a terminal rejection is replayed. Prompt and title text keep their whitespace. Blank text and NUL characters are invalid.

Unexpected provider errors and index storage failures retain their cause on the Host. Diagnostics record only the provider, operation and error category. Expected cancellation during disposal is silent.

For a provider with `configure`, the Host persists the actual binding as `bound` before asking for model and mode selection. An early baseline can confirm identity but cannot publish a ready Session. The Host checks both the returned identity and the requested values. On failure the error carries `stage: 'configure'` and `retryable: true`. Retry with the same operation id to resume configuration without another creation, including after restart. Only a confirmed rejection without a created Session enters the failure cache.

## Model Experience

None, as the directory routes user requests without composing model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The protocol is ahead of the implementation. Methods and fields without a capability behind them reject with `oa/unsupported`.
- The Host waits up to `writerWaitMs` for the previous writer to release the lock (8 seconds by default). A lock left by a crash is taken over, also when another process has its PID by then. When the index is damaged, the one before its last change is used and the damaged one is kept beside it under the time it was found. Without a sound one startup is blocked and both remain intact. An index that another version wrote is not damaged: startup is blocked and it stays as it is.
- Operation records have no expiry. The index stores SHA-256 digests rather than prompt bodies. A reader of the private file can still guess short prompts by comparing digests.

### Dev Note

Use `ctx.oaEmbeddedClaim.resolve` to check presentation. The Host resolves the full Session reference and never derives ownership from a title or id prefix.

Generate the Host descriptors with `pnpm run typecheck` before running the Gateway client test.

`tests/deployment.e2e.ts` starts the built Host with the released private daemon, so it belongs to `pnpm run test:e2e`. Run `pnpm run build` first, then `pnpm run test:e2e packages/oa/agent-directory/`.
