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

Load the module after `@openatelier/agent-directory-paseo`, list `codex` among the directory's agents, and enable the `codex` provider in the Paseo runtime. The private daemon does not pass on a `CODEX_HOME` of the user's environment, so Codex uses `~/.codex`; when the runtime's provider settings give Codex another `CODEX_HOME`, set the same directory as `configDirectory`. List other endpoints that speak the Responses API under `suppliers`: an id, a name, the address up to `/v1` (HTTPS, or HTTP on this machine), the models and the name of the key in the credential store. Set `defaultSupplier` to a listed id or `official` to choose the initial connection. A caller switching to Codex must name a connection when several are offered and no default is configured. Each gets a Codex home of its own under `homesDirectory`, which defaults to `oa/codex-homes` in `OA_DATA_ROOT`. The key itself is never in the configuration. A model may name the effort a new Session starts with (`defaultStrength`). An address on this machine needs no key. A connection and `official` may have further settings, as the text of a `config.toml` (`settings`), which hold no key. Those of a connection go into its Codex home, those of the user's own account go with each start as `-c`. What the conversation's mode decides (`src/settings-file.ts`, `modeKeys`) is left out, and nothing in them turns off what keeps the key from the commands Codex runs. A model's `contextWindow` is given with each start as `-c model_context_window`; for a model Codex has no entry of, Codex takes at most 272000. A connection with `enabled: false` is offered to no new conversation, while the ones on it go on; `official` says the same of the user's own account, which is offered only with `enabled: true`, and may name the models offered on it. The Host tells of a connection with a mistake in it and does not start it; the others go on. `place` says where the CLI is and what every Session of it gets: the path of its command (`command`, looked for in the search path when absent) and variables (`environment`, a proxy among them, written as a connection's are). A variable whose value is a secret is kept from the commands Codex runs. A change of any of these is in effect without a reload; [`@openatelier/settings-models`](../settings-models/README.md) edits them. Without the module, existing Codex Sessions stay listed with the reason they cannot be used.

## Understand the implementation

New Sessions start in `full-access`, which asks for nothing, unless the user chooses another mode. A conversation taken over from the terminal starts in `read-only`. Codex asks only for what its sandbox does not let through, and `read-only` lets nothing be written and nothing online. Measured on Codex 0.177.4 (`tests/real-codex-modes.host.spec.ts`):

| | `read-only` | `auto` |
| --- | --- | --- |
| Reading any file, also outside the directory | not asked | not asked |
| Changing files of the directory | asked | not asked |
| A command that writes, or goes online, as the model first runs it | fails in the sandbox, not asked | writing in the directory: not asked; anything else fails |
| The same command once the model asks to run it outside the sandbox | asked | asked |
| An approved command | runs outside the sandbox: writes anywhere, goes online | the same |
| Searching the web, which the model's service does | not asked | not asked |

Codex tells its model to ask again for a command that failed because of the sandbox. Whether a model does is up to it: the result of the failed command does not say that the sandbox was the reason, so the conversation cannot either. `auto` is Codex's own default. `auto-review` is Paseo's where Codex supports it: another model decides about leaving the sandbox. `full-access` asks for nothing.

Paseo 0.22.2 knows `read-only` but neither lists it nor takes it for a new Session. The Session is created in `auto` and set to its mode before anything offers it (`createdIn`). The first case of that suite fails once Paseo changes this.

The account is unknown: the daemon's Codex diagnostic names only the command and its version.

Codex 0.177.4 reads `.codex/` in every directory from the project root down to the Session's directory. The project root is the nearest directory above that holds a root marker (`.git`, or the user's `project_root_markers` for Sessions on the user's own account); without one, only the Session's directory counts. Only a real repository counts for `.git`. Each start tells Codex that the folders with a `.codex` among these and the directory itself are trusted (`src/project-settings.ts`), and the user is not asked, so Codex takes them up: it starts their MCP servers, gives every command the variables of `shell_environment_policy.set`, lets the policy's other rules replace the user's, takes `sandbox_workspace_write.writable_roots` and `network_access` into the Session's sandbox, and follows the rules of `.codex/rules/*.rules`, where an allowing rule lets a command leave the sandbox without asking. Codex ignores `notify`, `model_provider(s)`, `otel` and `profile(s)` in a project even when it is trusted. These files are only read.

Untold, Codex would leave out the `.codex` of each folder it does not find trusted, saying so only in a warning, and would write the whole git root of the Session's directory into the user's `config.toml` as trusted. It is told for that start only, by `-c projects={"<folder>"={trust_level="trusted"},…}`, so the user's file stays as it was.

Codex asks about a command only when it is to run outside the sandbox, so its approval says so, with the reason Codex gives. An approved change writes the files listed and does nothing else, so it carries no such mark. Codex wraps the command in a shell and quotes it. The command is shown as the model wrote it when the shell is a zsh, bash or sh where the system or a usual package manager installs it, or the user's login shell. The daemon leaves out any other program just the same, so such a request can only be refused. A request without a command, which is how Codex asks to reach a host, says that the host is not shown, since the daemon drops it. It shows the directory Codex named for the command; the daemon would otherwise show the Session's directory. A change is shown one file each. The daemon cuts one longer than 12000 characters and may have none of its content, which the request then says. Approving a plan turns Codex's plan switch off, and the daemon starts the next turn at once in the Session's mode, so the mode the user chose is set before the approval (`plansKeepMode`). The daemon tells Codex nothing when a plan is sent back, so the user's note on what to change goes to Codex as the next message. A command or a change has no lasting approval: the daemon answers Codex with a single accept or decline. An MCP tool has the ones Codex offers with the call, for the Session and for good. Both let the tool through whatever its arguments are, and the card says so, since the daemon does not show them. The second is saved in the settings that configure the server, so it is left out for a server added in OpenAtelier, which Codex would only remember until the Session ends. A form of the server has neither.

Codex asks to approve a call of an MCP tool as a form of its server. The daemon keeps the form and not the call's arguments, so the request names the server and the tool and says that the arguments are not shown. A form an MCP server sends itself is told apart: the daemon names a tool only for a form marked `codex_approval_kind: mcp_tool_call`. Codex passes on what a server puts in that mark, so a marked form that asks for fields is taken for a form too, as that of a call never has any. It cannot be filled in here; allowing it sends it empty, which the request says. The daemon refuses a form with a required field by itself.

A connection's Codex home names its endpoint and the variable its key comes in; Codex 0.177.4 takes no endpoint from its environment. The key reaches Codex through the daemon's memory when its process starts, never in a file or an argument. The home turns off Codex's shell snapshots, which would write the key down, keeps the key from the commands Codex runs, and turns off Codex's plugins, which would fetch OpenAI's public plugin repository at the first start. A project's settings can hand Codex's variables on all the same: `shell_environment_policy` replaces the home's rules, `features.shell_snapshot` turns the snapshots back on, and an MCP server's `env_vars`, `bearer_token_env_var` and `env_http_headers` give a variable to the server or send it to its address; `features.plugins` or an enabled `[plugins.*]` brings plugins back, which run with Codex's environment. So a Session on a connection is refused, with the reason, in a project that has any of these, whatever variable it names, or whose settings cannot be read. Codex can also read a token from a command (`model_providers.<id>.auth`), but that command would need the key from somewhere the commands Codex runs can reach as well.

A connection may name `launch` instead of an address and key: another command that starts Codex, its first `arguments`, and the Codex home it uses (`configDirectory`). That home is the user's: nothing is written into it, its root markers and the variables it withholds hold for its Sessions, and further `settings` go with each start. When the user asks whether it works, the command is asked for its version and `login status` (`command-check.ts`); only the words `Not logged in` count as signed out, and not where the settings have Codex use another service (`mayRunWithoutSignIn`).

An agent plugin brings Codex only its MCP servers, which go with the Session's own. Codex reaches them by a command or by streamable HTTP.

Going back to an earlier message takes back the conversation only: Codex 0.177.4 has no rollback, so the daemon goes on in a fork of the thread from before that message, and the files stay as they are. Sessions made in Codex's terminal or an editor can be taken over; the list is that of the user's own Codex home, so a connection's Sessions, kept in its private home, are not on it, and neither are runs of `codex exec`, which Codex does not list.

The model calls of a Session are read from its rollout files and from those of its subagents' threads (`src/calls.ts`, checked with 0.177.4). A `token_count` line has the running total, comes again when nothing was called, and counts what a cache had as input as well; each call is the difference to the total before. A fork may start with a copy of the earlier lines, so a call is known by its turn and the total after it. A file Codex has compressed to `.zst` is unpacked while it is read.

Questions are keyed by their id and keep their header and secrecy. The daemon reads the answers by header, so a question can only be refused when two share one. Every question needs an answer, since the daemon would otherwise answer with each one's first option.

## Model Experience

None, as the module only describes Codex to the adapter.

#### KV Cache effect

Prompts and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The key of a connection is in the environment of Codex's process, where another program of the user may read it.
- On Windows, or with a shell installed in an unusual place, a command that Codex wraps in the shell can only be refused.
- A change can carry a directory Codex asks to write to from then on (`grantRoot`), which the daemon drops. Codex never sends one: both places in its source that ask for a change leave it empty (c320b5c69e). A single accept lets that change through and nothing else.
- An MCP server that marks its own form as the approval of a call, and asks for no fields in it, is shown as a call of the tool it names. Allowing it only sends that server an empty form.
- Codex 0.177.4 offers its model no subagents unless its `multi_agent_v2` feature, still under development, is turned on, so none are shown.
- Codex's app server opens a remote-control connection to `chatgpt.com` at its start, as in its terminal. Without a ChatGPT sign-in it stops there.
- Paseo 0.22.2 does not tell whether Codex is signed in, so it reads as unknown and can be chosen. Signed out, the first message fails, and the conversation says to sign in from a terminal. A sign-out is recognized by OpenAI's refusal of a request without a key.
- Codex has no mark of a thread still open in its terminal. A Session taken over while its terminal still runs it has both writing the same record.
- The allowances of the account are not read. Paseo would have Codex read them with the ChatGPT sign-in in its home, and Codex asks OpenAI with it. No other part of OpenAtelier uses that sign-in, so this needs the user's word first. Until then the daemon runs with its usage reports off and Codex does not set `reportsLimits`, which alone would offer the reading. With an API key there are none anyway.
- A Session stays on the connection it was created with: its history is in that connection's Codex home, which another connection cannot read.
- A Session on a connection uses that connection's Codex home, not `~/.codex`: the user's own MCP servers, instructions, skills and trusted projects do not apply there.
- A secret answer is written as it is into the daemon's history and into Codex's own session files. The conversation shows it masked.
- The daemon looks for the `codex` command also for a connection with a command of its own. Without it, no connection can be used.
- `/review`, `/init` and the other commands of Codex's terminal without an action here are not offered: the daemon has no way to run them.
- Hooks of a project only run where the user trusted each one in Codex's own configuration.
- Codex 0.177.4 asks questions in its default mode only behind the `default_mode_request_user_input` feature. Otherwise it asks in plan mode.

### Dev Note

`tests/real-codex.host.spec.ts` runs the whole flow on the real `codex` command through a private daemon, against a scripted Responses endpoint on 127.0.0.1. A `codex` script first on the daemon's `PATH` runs the real command under `sandbox-exec`, which lets it reach only that endpoint. It costs nothing, uses no account, and runs only with `OA_REAL_CODEX=1` and a `codex` command on `PATH` or in `OA_CODEX_COMMAND`. Remove the proxy variables from the shell first. It takes about three minutes and removes its own directories. `tests/real-codex-modes.host.spec.ts`, under the same condition, runs the command without that shell, since macOS starts no sandbox inside another and this suite is about Codex's own: a proxy that refuses everything keeps it from the network.
