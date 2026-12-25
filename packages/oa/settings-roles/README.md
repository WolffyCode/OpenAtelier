---
description: "The Agent roles and Agent presets pages of the OpenAtelier settings."
kind: "package-reference"
---

# @openatelier/settings-roles

English | [中文](README.zh.md)

## Summary

This private plugin fills the Agent roles and Agent presets pages of the settings. A role is a named set of a system prompt, skills, MCP servers and plugins. The presets say which role a new conversation begins with: for all directories or for one, by CLI or by model provider.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

It takes no configuration. The roles are kept by [`@openatelier/agent-directory`](../agent-directory/README.md), and what they can carry comes from `ctx.agentMarket` of [`@openatelier/agent-market`](../agent-market/README.md). The CLIs, their model providers and their pictures come from [`@openatelier/settings-models`](../settings-models/README.md). The pages are `agent-roles`, `agent-roles.<role>`, `agent-roles.new`, `agent-presets` and `agent-presets.<directory>`.

## Understand the implementation

### Agent presets

The Host half offers the Remote `ctx.oaRolePresets`. It puts together what the user set, the CLIs and the directories of all conversations, and tells for every CLI and model provider the role a new conversation would begin with, where that comes from and what it would be if nothing were set there. `roleOfSeat` of `@openatelier/agent-directory/role-choice` decides that; the pages never do. Changes go to `ctx.oaAgentRoles`.

A directory is listed once a conversation was in it, or once the user adds it. The one for conversations in no project is OpenAtelier's own and is not listed; `isUnassignedWorkspace` of [`@openatelier/chat-composer-model`](../chat-composer-model/README.md) tells it. All worktrees of one Git repository count as its main one. `repository.ts` reads the skills, MCP servers and agents a repository brings. An MCP server is left out until the user has seen what it runs; its fingerprint changes with its declaration, so it is asked about again. The files are read again as the user comes to the directories, by `look`.

What is set for a CLI or provider goes once that is removed: a CLI the models page marks as `removed`, or a provider its CLI no longer lists. One that is turned off keeps what is set and is not listed.

`PresetCard` is the only card, for a CLI and for a directory. Its measures stand once, in `Presets.module.css`.

The work mode on DeepSeek's card is DSH's own default agent preset. It is read and written where DSH keeps it, so it holds already.

### Agent roles

One `RolesModel` stands behind these pages. A role that is being filled in is only in the model until it is saved, and whoever leaves its page is asked first. What the role carried as its page was opened leads the lists and stays there, so nothing moves while it is turned on and off. What runs commands says so in the line under its name once it is turned on, until the role is saved.

`limitsOf` names the agents that cannot use a thing or a part of it. It leaves out an agent that takes nothing of the kind yet.

`NotConnected`, on every other page, and the foot of a role's page draw the same message, `notConnected`: no CLI is given a role. Remove that message once one is.

## Model Experience

None. No agent is given a role yet.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- No CLI is given a role, so changing a role or a preset changes no conversation. What a repository brings is still read by each CLI itself, also when it is left out here.
- An MCP server that is out of reach is not told apart: nothing connects to it before an agent does.

### Dev Note

This package is private and is not published.
