---
description: "Codex for the OpenAtelier agent directory."
kind: "package-reference"
---

# @openatelier/agent-codex

English | [中文](README.zh.md)

## Summary

This module adds Codex to the Host's agents. It describes Codex to `@openatelier/agent-directory-paseo`, which runs it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Load the module after `@openatelier/agent-directory-paseo`, list `codex` among the directory's agents, and enable the `codex` provider in the Paseo runtime. The private daemon does not pass on a `CODEX_HOME` of the user's environment, so Codex uses `~/.codex`; when the runtime's provider settings give Codex another `CODEX_HOME`, set the same directory as `configDirectory`. List other endpoints that speak the Responses API under `suppliers`: an id, a name, the address up to `/v1`, the models and the name of the key in the credential store. Each gets a Codex home of its own under `homesDirectory`, which defaults to `oa/codex-homes` in `OA_DATA_ROOT`. The key itself is never in the configuration. Without the module, existing Codex Sessions stay listed with the reason they cannot be used.

## Understand the implementation

New Sessions start in `auto`, Codex's own default: edits in the workspace and commands in the sandbox run without asking, and the user is asked only before a command leaves the sandbox. Paseo 0.22.2 offers no mode that asks before each one, and its own default is `auto-review` where Codex supports it, which hands the user's approvals to a reviewer agent. The account is unknown: the daemon's Codex diagnostic names only the command and its version.

Codex 0.177.4 reads `.codex/` in every directory from the project root down to the Session's directory. The project root is the nearest directory above that holds a root marker (`.git` unless the user's configuration sets `project_root_markers`); without one, only the Session's directory counts. It starts the MCP servers of those folders even when the project is not trusted, so the directory asks the user first. The module lists those servers, the hooks of `config.toml` and `hooks.json`, and the plugins the folders turn on, by name only. A project that Codex's own configuration marks as trusted, for the Session's directory or its project root, counts as trusted. These files are only read.

A command's approval shows the directory Codex named for it; the daemon would otherwise show the Session's directory. A change is approved only when the whole diff is shown; the daemon cuts one longer than 12000 characters. An MCP request can only be refused, because the daemon keeps the server's form and not the call's input.

A connection's Codex home names its endpoint and the variable its key comes in; Codex 0.177.4 takes no endpoint from its environment. The key reaches Codex through the daemon's memory when its process starts, never in a file or an argument. The home turns off Codex's shell snapshots, which would write the key down, and keeps the key from the commands Codex runs.

Questions are keyed by their id and keep their header and secrecy. The daemon reads the answers by header, so a question can only be refused when two share one. Every question needs an answer, since the daemon would otherwise answer with each one's first option.

## Model Experience

None, as the module only describes Codex to the adapter.

#### KV Cache effect

Prompts and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A Session on a connection uses that connection's Codex home, not `~/.codex`: the user's own MCP servers, instructions, skills and trusted projects do not apply there.
- A secret answer is written as it is into the daemon's history and into Codex's own session files. The conversation shows it masked.
- Hooks of a project only run where Codex's configuration trusts the project and each hook. The list names them all the same, and leaves out the hooks Codex reads from the main checkout of a linked worktree.
- Codex 0.177.4 asks questions in its default mode only behind the `default_mode_request_user_input` feature. Otherwise it asks in plan mode.

### Dev Note

`tests/real-codex.host.spec.ts` runs the whole flow on the real `codex` command through a private daemon, against a scripted Responses endpoint on 127.0.0.1. A `codex` script first on the daemon's `PATH` runs the real command under `sandbox-exec`, which lets it reach only that endpoint. It costs nothing, uses no account, and runs only with `OA_REAL_CODEX=1` and a `codex` command on `PATH` or in `OA_CODEX_COMMAND`. Remove the proxy variables from the shell first. It takes about three minutes and removes its own directories.
