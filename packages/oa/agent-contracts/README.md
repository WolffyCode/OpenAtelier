---
description: "OpenAtelier agent protocol types."
kind: "package-reference"
---

# @openatelier/agent-contracts

English | [中文](README.zh.md)

## Summary

Agent catalog, Session index, conversation and provider types.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Import the three services from `@openatelier/agent-contracts/public` with `import type`. The browser addresses Sessions by Host and OpenAtelier id. Host plugins use `@openatelier/agent-contracts/host` for provider registration and native references. Agent plugins, MCP servers and shared instructions are declared in `@openatelier/agent-contracts/extensions`. Those of agent roles are in `@openatelier/agent-contracts/roles`. Import `OaSessionId` from `@openatelier/agent-contracts/ids`. Its brand differs from the DSH Session id.

## Understand the implementation

The public entry projects selected ACP fields. Where ACP v1 has no shape for something, such as queued messages or a repeated model request, the type says that it is OpenAtelier's own.

An interface decides what to show from three things only: `capabilities` on an agent, `actions` on a Session, and the lists and options an agent reports. It never tests an agent's id. A provider reports a capability only when the method behind it works.

`SessionState` holds what is true of a Session now, beside its rows. A `state` frame replaces the fields it carries. A row is final once `SessionState.turn` names another turn or none.

A permission request always carries what is known about the call. The user can approve and refuse each one, with one exception: with `refusalOnly` only refusals are offered, above all because the command shown is not the one that would run. `unshown` lists what cannot be shown, such as the arguments of a call, and `outsideSandbox`, `runsInBackground` and `replacesAll` say in what the call goes further than usual. The interface shows each of these before the user decides, and such a request offers a single approval only. `directoryUnknown` says that nobody knows where a command will run, which the user may accept. The Host entry re-exports activity types from the workspace service.

A conversation error item carries `turn-failed` when the model or provider ends a turn with an error. An individual operation reports its own failure code.

Providers that apply model or permission choices after creation implement the optional Host method `AgentProvider.configure`. The directory persists the actual binding first. Each attempt reads current choices, applies only missing changes and returns the confirmed Session. A failed attempt leaves the operation bound for another attempt with the same id. Providers that create with all choices in one call omit the method.

A provider whose agent records its model calls implements `AgentProvider.calls`. It tells each with a key that stays the same however often it is read, in batches with a mark to go on from. A gap says that some are missing, and the mark then stays before the first record that could not be read.

## Model Experience

None, as the package only declares types.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- HostId and HostEntry are local declarations until the hosts package supplies both types.

### Dev Note

Review the public declaration snapshot whenever a service or the ACP baseline changes.
