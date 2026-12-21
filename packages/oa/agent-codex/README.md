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

Load the module after `@openatelier/agent-directory-paseo`, list `codex` among the directory's agents, and enable the `codex` provider in the Paseo runtime. The private daemon does not pass on a `CODEX_HOME` of the user's environment, so Codex uses `~/.codex`; when the runtime's provider settings give Codex another `CODEX_HOME`, set the same directory as `configDirectory`. List other endpoints that speak the Responses API under `suppliers`: an id, a name, the address up to `/v1` (HTTPS, or HTTP on this machine), the models and the name of the key in the credential store. Each gets a Codex home of its own under `homesDirectory`, which defaults to `oa/codex-homes` in `OA_DATA_ROOT`. The key itself is never in the configuration. Without the module, existing Codex Sessions stay listed with the reason they cannot be used.

## Understand the implementation

New Sessions start in `auto`, Codex's own default: edits in the workspace and commands in the sandbox run without asking, and the user is asked only before a command leaves the sandbox. Paseo 0.22.2 offers no mode that asks before each one, and its own default is `auto-review` where Codex supports it, which hands the user's approvals to a reviewer agent. The account is unknown: the daemon's Codex diagnostic names only the command and its version.

Codex 0.177.4 reads `.codex/` in every directory from the project root down to the Session's directory. The project root is the nearest directory above that holds a root marker (`.git`, or the user's `project_root_markers` for Sessions on the user's own account); without one, only the Session's directory counts. Even in a project it does not trust, it starts the MCP servers of those folders, gives every command the variables of `shell_environment_policy.set`, lets `shell_environment_policy.exclude` replace the user's exclusions, and takes `sandbox_workspace_write.writable_roots` and `network_access` into the Session's sandbox. So the directory asks the user first. The module lists those servers, the hooks of `config.toml` and `hooks.json`, the plugins the folders turn on by name only, and the settings that widen the sandbox or the environment, with no variable's value. `notify` and `model_providers` are ignored in a project. A project that Codex's own configuration marks as trusted, for the Session's directory or its project root, counts as trusted. These files are only read.

Codex asks only before a command or a change leaves its sandbox, so an approval is marked as running outside the sandbox, with the reason Codex gives. It shows the directory Codex named for the command; the daemon would otherwise show the Session's directory. A change is approved only when the whole diff is shown, one file each; the daemon cuts one longer than 12000 characters. Approving a plan turns Codex's plan switch off and goes on in `auto`; full access is chosen among the modes, which ask first. There is no approval for the rest of the Session: the daemon answers Codex with a single accept or decline. An MCP request can only be refused, because the daemon keeps the server's form and not the call's input.

A connection's Codex home names its endpoint and the variable its key comes in; Codex 0.177.4 takes no endpoint from its environment. The key reaches Codex through the daemon's memory when its process starts, never in a file or an argument. The home turns off Codex's shell snapshots, which would write the key down, and keeps the key from the commands Codex runs. A project's `shell_environment_policy` replaces that, so a Session on a connection is refused, with the reason, in a project that sets any of its rules or whose settings cannot be read. Codex can also read a token from a command (`model_providers.<id>.auth`), but that command would need the key from somewhere the commands Codex runs can reach as well.

An agent plugin brings Codex only its MCP servers, which go with the Session's own. Codex reaches them by a command or by streamable HTTP.

Questions are keyed by their id and keep their header and secrecy. The daemon reads the answers by header, so a question can only be refused when two share one. Every question needs an answer, since the daemon would otherwise answer with each one's first option.

## Model Experience

None, as the module only describes Codex to the adapter.

#### KV Cache effect

Prompts and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The key of a connection is in the environment of Codex's process, where another program of the user may read it.
- A Session stays on the connection it was created with: its history is in that connection's Codex home, which another connection cannot read.
- A Session on a connection uses that connection's Codex home, not `~/.codex`: the user's own MCP servers, instructions, skills and trusted projects do not apply there.
- A secret answer is written as it is into the daemon's history and into Codex's own session files. The conversation shows it masked.
- `/review`, `/init` and the other commands of Codex's terminal without an action here are not offered: the daemon has no way to run them.
- Hooks of a project only run where Codex's configuration trusts the project and each hook. The list names them all the same, and leaves out the hooks Codex reads from the main checkout of a linked worktree.
- Codex 0.177.4 asks questions in its default mode only behind the `default_mode_request_user_input` feature. Otherwise it asks in plan mode.

### Dev Note

`tests/real-codex.host.spec.ts` runs the whole flow on the real `codex` command through a private daemon, against a scripted Responses endpoint on 127.0.0.1. A `codex` script first on the daemon's `PATH` runs the real command under `sandbox-exec`, which lets it reach only that endpoint. It costs nothing, uses no account, and runs only with `OA_REAL_CODEX=1` and a `codex` command on `PATH` or in `OA_CODEX_COMMAND`. Remove the proxy variables from the shell first. It takes about three minutes and removes its own directories.
