---
description: "The OpenAtelier backend service."
kind: "package-reference"
---

# @openatelier/backend

English | [中文](README.zh.md)

## Summary

This private Host plugin runs the paseo service and passes on, unchanged, everything that concerns conversations. It keeps no copy of them.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Other packages reach the backend through its service, not through imports: the package exports its plugin entry only. Types come from [`backend-contract`](../backend-contract/README.md).

<a id="understand-the-implementation"></a>
## Understand the implementation

Each folder states in its `contract.ts` what the others may use. The code of a folder imports another folder's `contract.ts` as types; `src/index.ts` alone puts the implementations together.

Nothing here keeps a conversation, judges a call or waits on its behalf. A call is a row of the interface table in `backend-contract`; only a row that says `adapt`, and why, has a function of its own.

### `kernel/`

Starts, takes over, restarts and stops the paseo service, and holds the one connection to it. `connect` waits while the service starts, hands out the client while it reconnects, and rejects while it is offline. `KernelConnection.ended` tells that a client will not come back; the official client mends every other drop itself. When the plugin goes, only the connection ends, and the agents work on.

`capabilities.ts` names what the connection says it can handle beyond the client's defaults. Without them Paseo leaves conversations out of the list.

### `passthrough/`

Passes calls and subscriptions on by the interface table, with the functions of its `adapt` rows.

### `providers/`

Saves complete Claude and Codex entries in the local Paseo configuration. Saving keeps masked values and reloads the configuration. Only listed model names, configuration directories and relay addresses without credentials, queries or fragments are visible in provider environments. Removing a provider also removes it from title generation.

### `hooks/`

Runs what plugins add before a conversation is created or a message is sent.

### `oa/`

Keeps the list of abilities and takes the commands of `oa`.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The plugin entry provides nothing yet, and no profile mounts it.

<a id="dev-note"></a>
### Dev Note

Paseo's client, its socket and its folder never leave the package.
