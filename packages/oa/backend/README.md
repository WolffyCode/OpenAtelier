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

Plugins of the Host inject `oaBackend` and call `ctx.oaBackend.host(id)`, with the same methods as in the interface. Other packages import nothing from here but the plugin entry, which declares the service. Types come from [`backend-contract`](../backend-contract/README.md).

<a id="understand-the-implementation"></a>
## Understand the implementation

Each folder states in its `contract.ts` what the others may use. The code of a folder imports another folder's `contract.ts` as types; `src/index.ts` alone puts the implementations together.

Nothing here keeps a conversation, judges a call or waits on its behalf. A call is a row of the interface table in `backend-contract`; only a row that says `adapt`, and why, has a function of its own.

### `kernel/`

Starts, takes over, restarts and stops the paseo service, and holds the one connection to it. `connect` waits while the service starts, hands out the client while it reconnects, and rejects while it is offline. `KernelConnection.ended` tells that a client will not come back; the official client mends every other drop itself. When the plugin goes, only the connection ends, and the agents work on.

`capabilities.ts` names what the connection says it can handle beyond the client's defaults. Without them Paseo leaves conversations out of the list.

The desktop includes `@openatelier/oa-cli` through the backend’s production dependencies. Startup checks that the resolved package contains `lib/types/bin.js`. With `commands`, the kernel publishes the supplied launchers before it starts or takes over the supervisor. A failed write prevents startup. Without them the directory stays unchanged. The private `paseo` path remains selected in both cases.

### `passthrough/`

Passes calls and subscriptions on by the interface table, with the functions of its `adapt` rows. A `pass` row hands its arguments to the method of the official client as they are, so a new row needs no code. A subscription holds what a slow window has not read yet; past `backlogLimit` it ends with an error, and the window opens it again.

`files.read` is the one call that refuses something by itself: the files of the paseo service hold keys, so only the user's content in its folder is read (`private-files.ts`).

### `remote.ts`

The only way in from a window: `call` for one answer and `watch` for a stream, each with the name of a row. Failures travel as answers, because an error thrown across keeps its code and message only, and those of Paseo carry more.

### `providers/`

Saves complete Claude and Codex entries in the local Paseo configuration. Saving keeps masked values and reloads the configuration. Only listed model names, configuration directories and relay addresses without credentials, queries or fragments are visible in provider environments. Removing a provider also removes it from title generation.

### `hooks/`

Runs what plugins add before a conversation is created or a message is sent, one after the other. Each has `hookMs`, all together `hooksTogetherMs`. When one fails, a conversation is not created. A message goes out without what that plugin adds.

### `oa/`

Listens for one command per local connection in the private run directory. It checks the arguments against the same ownership table as the CLI. A forwarded command gets a private directory and a single connection to the supervisor it observed. The listener removes its abandoned directories and publication files after checking the owner and process. It revokes unclaimed connections after 15 seconds and drops both ends if the supervisor changes before the channel opens.

Status reports the supervisor separately from the worker and leaves private endpoints out. A stopped supervisor is a successful status observation. Reload and restart use the shared kernel. Configuration reads use the masked settings and updates go through the same field checks as the interface. Deletion is unavailable.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The client is borrowed from [`paseo-runtime`](../paseo-runtime/README.md) (`borrowed-kernel.ts`) until `kernel/` starts the service itself.
- `chat.resumeCommand` fails with a message that names it.
- When a plugin adds nothing to a message because it failed, only the log says so.

<a id="dev-note"></a>
### Dev Note

Paseo's client, its socket and its folder never leave the package.
