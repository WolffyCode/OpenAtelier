---
description: "Session choices and editor hints for OpenAtelier conversations."
kind: "package-reference"
---

# @openatelier/chat-composer-model

English | [中文](README.zh.md)

## Summary

The embedded conversation plugin owns a registry of composer models. The agents to choose from come from `ctx.agentSessions`, in the order the directory gives them. A blank conversation goes to nobody before one of them is chosen, so its composer is blocked until then (`draft-source.ts`).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Call `createComposerRegistry(ctx)` once per plugin and `open(binding, instance)` for each retained Session surface. Read the snapshot through `getSnapshot`, subscribe to changes and dispose the surface on unmount. The plugin disposes its registry on unload. `carry(from, to)` sets a blank conversation to everything another one is set to through `ctx.agentSessions.copyDraft`, and returns what is missing. `lockForDirectory(session, reason)` has nothing set or sent while a blank conversation is given another directory, and refuses while a setting, command or message of it is under way.

`isUnassignedWorkspace(workspace)` from `@openatelier/chat-composer-model/unassigned-workspace` tells which workspace stands for no project: the first-use one DSH makes, while it keeps its automatic title. The composer and the conversation tree both ask it.

## Understand the implementation

Each surface browses its own model list. The choice of model or effort is kept with the draft until its first message. A started conversation goes on with another model, effort or mode where the agent offers it (`runningCli`), and at once with a connection that knows the conversation. Another CLI, or a connection that keeps its conversations elsewhere, is only noted: the next message takes the conversation there (`Snapshot.handover`), in the mode of the same name or a stricter one. While a message waits to do that, nothing else can be chosen. A conversation that cannot leave its agent lists that one alone. The commands `/model`, `/effort` and `/mode` take a value that names one row, or open the list (`commands.ts`). The composer saves successful selections in local storage (`oa.composer.preferences`). Clearing that entry resets the preferences. New drafts prefer the last CLI on this host and its last available connection, then the configured default or the first available connection. Each connection remembers its model, permission and supported switches. Selecting any Claude permission leaves planning, even when reselecting the previous permission. Codex keeps planning independent of permissions. Each model remembers its own effort. Unavailable model, effort or permission choices fall back to the offered default or the first option. What the Host found wrong with a connection stands under its name and keeps nobody from choosing it or sending on it: whether it works is told in the conversation. A connection turned off in the settings is listed only for the conversation that is on it. The picker leads to the settings of the CLI it shows (`manage`). The editor owns submission and keyboard events. The model supplies hints and handles picker navigation.

`registry.holds` tells which of the conversations shown cannot be talked in although nothing is wrong with them, and the one step that helps (`hold.ts`): the CLI or the provider of a started one is removed, or no key is stored; or nothing can start a blank one. A CLI or provider that is only turned off holds nobody. Nothing is told while a turn runs, before the conversation is read, while the Host is away, and before the CLIs are found; what was found stands while a CLI is looked at again. Who is signed in to a CLI is not known here and holds nobody. When the preferred agent is unavailable, the composer tries agents in directory order. It waits for a pending lookup before trying another account.

## Model Experience

Indirectly, through the existing Session service that applies model and effort choices.

#### KV Cache effect

The composer adds no prompt prefix. Changing a model can change cache reuse.

## Known Limitations and Deferred Work

- Missing usage metrics remain absent.

### Dev Note

Tests use synthetic catalogs and Session facts.
