---
description: "The oa command of OpenAtelier."
kind: "package-reference"
---

# @openatelier/oa-cli

English | [中文](README.zh.md)

## Summary

The program behind the `oa` command, by which agents and people use OpenAtelier from a terminal.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Call `runOa(argv, root)` once in a dedicated command process with the arguments after `oa` and the channel data directory. Use its return value as the exit code. The official CLI can also exit the process directly. With no arguments, `oa` displays help. Unknown commands and explicit `--host` or `--home` selectors fail locally.

The private `oa` and `paseo` launchers pass an absolute `OA_DATA_ROOT` to `lib/types/bin.js`. When the variable is absent, the terminal launcher uses the installed application's `oaChannel` in `app.asar/package.json` and the desktop's channel paths. An invalid override or an unidentified channel stops the command. The entry clears `OA_DATA_ROOT` and `ELECTRON_RUN_AS_NODE` before invoking the CLI.

<a id="understand-the-implementation"></a>
## Understand the implementation

For commands requiring a backend, `oa` reads `run/backend.json` and retries the local connection for up to 15 seconds. It sends one [`OaCommand`](../backend-contract/README.md) JSON line with the arguments, working directory and, when present, the caller ID from `PASEO_AGENT_ID`. It never resends the request. Once connected, it waits up to 30 seconds for a response, or three minutes for a restart. On `OA_TIMEOUT`, check the result before resending. The limit ends when the backend hands off the connection. Only a command marked for forwarding can run against the private directory returned by the backend. Help and hooks run locally.

The pinned official CLI is a production dependency. The desktop smoke test checks its license and command files, counts server installations, and runs help and an offline listing with the packaged executable. Only help text changes names. When a connection drops during delivery, check `oa logs <id>` before resending. If a new agent ID was unavailable, use `oa ls`. In JSON mode workspace notices can precede the final error object on stderr.

<a id="model-experience"></a>
## Model Experience

None, as the package adds no model input.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The backend socket server and window integration are separate from this client.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published.
