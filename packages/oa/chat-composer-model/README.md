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

Each surface browses its own model list. The choice of model or effort is kept with the draft until its first message. A started conversation goes on with another model, effort or mode where the agent offers it (`runningCli`), and at once with a connection that knows the conversation. Another CLI, or a connection that keeps its conversations elsewhere, is only noted: the next message takes the conversation there (`Snapshot.handover`), in the mode of the same name or a stricter one. While a message waits to do that, nothing else can be chosen. A conversation that cannot leave its agent lists that one alone. The commands `/model`, `/effort` and `/mode` take a value that names one row, or open the list (`commands.ts`). The registry remembers successful choices in memory by host, runtime and connection until the plugin unloads. Where the Host sets the connection new conversations start on, that one is taken with its defaults instead, also while something is wrong with it (`Recall.restore`). What the Host found wrong with a connection stands under its name and keeps nobody from choosing it or sending on it: whether it works is told in the conversation. A connection turned off in the settings is listed only for the conversation that is on it. The picker leads to the settings of the CLI it shows (`manage`). The editor owns submission and keyboard events. The model supplies hints and handles picker navigation.

`registry.holds` tells which of the conversations shown cannot be talked in although nothing is wrong with them, and the one step that helps (`hold.ts`): the CLI or the provider of a started one is removed, nobody is signed in or no key is stored; or nothing can start a blank one. A CLI or provider that is only turned off holds nobody. Nothing is told while a turn runs, before the conversation is read, while the Host is away, and before the CLIs are found; what was found stands while a CLI is looked at again. Nobody counts as signed out unless that is certain for the conversation's directory (`agentSessions.seenFrom`), and a conversation answered on its connection is not held for it at all. A blank conversation starts on the first agent in the user's order with a connection nothing certain speaks against: one whose command failed or did not answer is taken, and one still being looked at is waited for, so that it never starts on another account unnoticed.

## Model Experience

Indirectly, through the existing Session service that applies model and effort choices.

#### KV Cache effect

The composer adds no prompt prefix. Changing a model can change cache reuse.

## Known Limitations and Deferred Work

- Missing usage metrics remain absent.

### Dev Note

Tests use synthetic catalogs and Session facts.
