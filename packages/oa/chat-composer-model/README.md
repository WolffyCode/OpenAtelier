---
description: "Session choices and editor hints for OpenAtelier conversations."
kind: "package-reference"
---

# @openatelier/chat-composer-model

English | [中文](README.zh.md)

## Summary

The embedded conversation plugin owns a registry of composer models. The agents to choose from come from `ctx.agentSessions`, in the order the directory gives them; the one that brings its own conversations is served by DSH, any other one through the directory.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Call `createComposerRegistry(ctx)` once per plugin and `open(binding, instance)` for each retained Session surface. Read the snapshot through `getSnapshot`, subscribe to changes and dispose the surface on unmount. The plugin disposes its registry on unload. `carry(from, to)` sets a blank conversation to everything another one is set to, the agent's part through `ctx.agentSessions.copyDraft` and DSH's own part on the Session, reads it back and returns what is missing. `lockForDirectory(session, reason)` has nothing set or sent while a blank conversation is given another directory, and refuses while a setting, command or message of it is under way. `reset(session)` sets a blank conversation that was left back to the model, mode and planning a new one has, and tells whether it has them.

`isUnassignedWorkspace(workspace)` from `@openatelier/chat-composer-model/unassigned-workspace` tells which workspace stands for no project: the first-use one DSH makes, while it keeps its automatic title. The composer and the conversation tree both ask it.

## Understand the implementation

Each surface browses its own model list. Selecting a model or effort updates the shared Session through its model directory; for an agent of the directory the choice is kept with the draft until its first message. A started conversation keeps its agent and goes on with another model, effort or mode where the agent offers it (`runningCli`); its connection alone is listed when it cannot leave it. The commands `/model`, `/effort` and `/mode` take a value that names one row, or open the list (`commands.ts`). The registry remembers successful choices in memory by host, runtime and connection until the plugin unloads. Where the Host sets the connection new conversations start on, that one is taken with its defaults instead, also while something is wrong with it (`Recall.restore`). What the Host found wrong with a connection stands under its name and keeps nobody from choosing it or sending on it: whether it works is told in the conversation. A connection turned off in the settings is listed only for the conversation that is on it. The picker leads to the settings of the CLI it shows (`manage`). A connection of DSH that cannot list its models keeps those it listed last. The editor owns submission and keyboard events. The model supplies hints and handles picker navigation.

`registry.holds` tells which of the conversations shown cannot be talked in although nothing is wrong with them, and the one step that helps (`hold.ts`): the CLI or the provider of a started one is removed, nobody is signed in or no key is stored; or nothing can start a blank one. A CLI or provider that is only turned off holds nobody. Nothing is told while a turn runs, before the conversation is read, while the Host is away, and before the CLIs are found; what was found stands while a CLI is looked at again. Nobody counts as signed out unless that is certain for the conversation's directory (`agentSessions.seenFrom`), and a conversation answered on its connection is not held for it at all. A blank conversation starts on the first agent in the user's order with a connection nothing certain speaks against: one whose command failed or did not answer is taken, and one still being looked at is waited for, so that it never starts on another account unnoticed.

## Model Experience

Indirectly, through the existing Session service that applies model and effort choices.

#### KV Cache effect

The composer adds no prompt prefix. Changing a model can change cache reuse.

## Known Limitations and Deferred Work

- Cross-runtime context transfer requires a backend that supports it. Missing usage metrics remain absent.

### Dev Note

Tests use synthetic catalogs and Session facts.
