---
description: "The Agent roles pages of the OpenAtelier settings."
kind: "package-reference"
---

# @openatelier/settings-roles

English | [中文](README.zh.md)

## Summary

This private browser plugin fills the Agent roles pages of the settings: all roles as cards, and one page to fill in each. A role is a named set of a system prompt, skills, MCP servers and plugins.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

It takes no configuration. The roles are kept by [`@openatelier/agent-directory`](../agent-directory/README.md), and what they can carry comes from `ctx.agentMarket` of [`@openatelier/agent-market`](../agent-market/README.md). The pages are `agent-roles`, `agent-roles.<role>` and `agent-roles.new`.

## Understand the implementation

One `RolesModel` stands behind every page. A role that is being filled in is only in the model until it is saved, and whoever leaves its page is asked first. What the role carried as its page was opened leads the lists and stays there, so nothing moves while it is turned on and off. What runs commands says so in the line under its name once it is turned on, until the role is saved.

`limitsOf` names the agents that cannot use a thing or a part of it. It leaves out an agent that takes nothing of the kind yet.

`NotConnected` and the foot of a role's page draw the same message, `notConnected`: no CLI is given a role. Remove that message once one is.

## Model Experience

None. No agent is given a role yet.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- No CLI is given a role, so changing one changes no conversation.
- An MCP server that is out of reach is not told apart: nothing connects to it before an agent does.

### Dev Note

This package is private and is not published.
