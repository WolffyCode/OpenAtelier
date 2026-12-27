---
description: "Whether work runs on the Host, and keeping its computer awake meanwhile."
kind: "package-reference"
---

# @openatelier/power

English | [中文](README.zh.md)

## Summary

This private Host plugin tells whether CLI conversations or other workspace activities are running, and holds off the idle sleep of the computer for as long as they do, when the user wants that.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The deployment mounts the plugin as `oa-power`. Its configuration is changed on the General page of the settings.

| Field | Meaning |
|---|---|
| `keepAwake` | Whether the computer stays awake while work runs. Off by default; a change applies at once. |
| `checkIntervalMs` | Milliseconds between two looks at what runs, 30000 by default. |

Clients mount `@openatelier/power/remote`; `describe()` tells whether this computer can be kept awake at all. The desktop Host asks the exported functions before an update, before quitting and for the menu of its icon: `inspectTasks` for all work, `countRunningChats` for the number of conversations.

<a id="understand-the-implementation"></a>
## Understand the implementation

`KeepAwake` looks at once when the setting is turned on, then every interval. While work runs it keeps one `/usr/bin/caffeinate -i -w <pid>` alive. `-i` holds off idle sleep only: the screen still turns off, and closing the lid or choosing Sleep still sleeps. `-w` ends the process when the Host is gone, however that came about.

The private runtime registers Claude and Codex conversations with `workspaceRegistry.activities`. `inspectTasks` checks that registry, including other workspace activity. A missing runtime or an inconclusive check cannot establish idleness. `countRunningChats` never starts the daemon and returns no count without a runtime.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Only macOS is supported. Elsewhere `describe()` says so and the setting has no effect.
- A conversation left waiting for an answer keeps the computer awake until it is answered or stopped.
- Work that starts between two looks is held from the next one on.

<a id="dev-note"></a>
### Dev Note

The tests replace the process that holds the computer.
