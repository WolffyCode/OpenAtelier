---
description: "Claude Code for the OpenAtelier agent directory."
kind: "package-reference"
---

# @openatelier/agent-claude

English | [中文](README.zh.md)

## Summary

This module adds Claude Code to the Host's agents. It describes Claude Code to `@openatelier/agent-directory-paseo`, which runs it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Load the module after `@openatelier/agent-directory-paseo`, list `claude-code` among the directory's agents, and enable the `claude` provider in the Paseo runtime. Set `configDirectory` when the runtime gives Claude Code its own `CLAUDE_CONFIG_DIR`. List other endpoints that speak Anthropic's API under `suppliers`: an id, a name, the address, the models and the name of the key in the credential store. The key itself is never in the configuration. Without the module, existing Claude Code Sessions stay listed with the reason they cannot be used.

## Understand the implementation

New Sessions start in `default`, which asks. Paseo's own default, `auto`, lets a classifier approve on the user's behalf. Measured on Claude Code 2.1.354 (`tests/real-glm-modes.host.spec.ts`): `default` asks before a change of a file, a command that changes something, a file read outside the directory, also by a command, and a search of the web; reading in the directory and commands that only read there are not asked about. `acceptEdits` changes files of the directory unasked, also with a plain command such as `touch`, and still asks before other commands and before reading outside the directory. While it plans, Claude Code 2.1.354 would by default have its classifier decide about a command that changes something, in `default` too, and ask nothing. The private daemon starts it with `useAutoModeDuringPlan` off (`paseo-runtime`, `fixedOptions`), over the user's own setting and only for that start: then it asks about such a command whichever mode was chosen before, also `auto` and `bypassPermissions`.

Paseo 0.22.2 drops some of a call's input from the detail it shows. The module reads it from the request itself, also for a subagent's: a shell command that runs in the background or outside the sandbox and an Edit that replaces every match say so. The number of matches is not given, since Claude Code counts them when it runs. The module knows the fields that the view of each tool shows. Any other field, or one with a value whose meaning is not known, is named with its value, and a tool without such a view is shown with its whole input. The fields of an MCP tool mean what its server says and are shown with its whole input. Any of these can be approved for the one call, never by a rule or a change of mode. A command shown other than the input has it can only be refused.

Claude Code suggests permission rules with a request. They are offered for the Session, and for the project when Claude Code would save them itself, in the project's local settings. A rule without content covers every call of its tool, and names that tool in `wholeTools`. Commands that only exist in Claude Code's own terminal interface are carried out by OpenAtelier or left out.

The account comes from the Auth row of the daemon's diagnostic, which runs up to the rows the daemon appends. Only one Auth row whose whole value is JSON with a boolean `loggedIn` counts, apart from the one line the daemon adds because the command exits 1 when signed out. Any other output reads as unknown.

When a program drives Claude Code it skips its own trust question and runs the hooks, MCP servers and plugins of the directory, and the commands its settings name, such as `apiKeyHelper`. The module lists them from the project settings and every `.mcp.json` upward, and reads where the user already trusted a directory from Claude Code's state file. It writes to none of these files. The directories it names as those files are taken from (`layers`) are the ones that hold a `.mcp.json`, at any height, or a `.claude`, up to the repository's root. Each plugin the project turns on is named, with its hooks and MCP servers when a copy is on this machine: the installed one, or the one in its marketplace. The others are marked as not readable. Permission rules, further directories, environment variables and sandbox settings of the project are listed as what widens its permissions. So are the permission modes of the project's agents, whose hooks and MCP servers are listed with the rest. What looks like a password or key in a value, a command or an address is masked.

Claude Code loads agent plugins as a whole from their directories, and works in further directories given with `--add-dir`. A Session can start as an agent of the user or the project (`--agent`), found as Claude Code finds them: upward to the repository's root, the nearest of a name first. Its file may ask for a permission mode (`fileModeId`). A Session started as the agent does not take it: Claude Code goes by the mode the daemon gives it on the command line (measured on 2.1.353 for every mode). It is different when a Session hands work to the agent as a subagent, which Claude Code may do with every agent of the user and the project. Measured on 2.1.353 in a Session that asks: with `acceptEdits` the subagent changes files unasked and asks for other commands, with `auto` it asks for nothing and a classifier decides, with `dontAsk` it is refused what would be asked for, and with `plan` or `bypassPermissions` it asks for everything. Claude Code's documentation says that `bypassPermissions` applies, so it is marked like the first two (`mayActUnasked`), as is any mode not known here, in the choice and in what widens the directory's permissions. Fallback models are given with `--fallback-model`.

Claude Code skips a settings file it cannot read without a word when a program drives it. The module checks the user's and the project's files itself, and names each one that is no JSON or has a part of the wrong shape.

A question is keyed by its full text, as Claude Code reads the answers. Several answers to one question are joined into one text.

## Model Experience

None, as the module only describes Claude Code to the adapter.

#### KV Cache effect

Prompts and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The account status comes from the JSON `loggedIn` field of `claude auth status`, which Paseo appends to its diagnostic. Any other output reads as unknown. Signed out was checked with the real command, 2.1.354, in a configuration directory of its own; signed in only with synthetic output.
- `claude auth status` (2.1.354) does not see every key. It reports a sign-out for a token or key in the `env` of a project's settings, also when it is asked in that project, and for a project's `apiKeyHelper` when it is asked elsewhere, as the daemon does. A Session there runs all the same, so a missing sign-in is told and holds nothing back. A key in the user's own settings is seen.
- The daemon gets no key from the environment of the Host, so one set only in a shell neither counts as a sign-in nor reaches a Session.
- When a relay refuses its key, Claude Code itself says `Not logged in · Please run /login`. The conversation says instead that the key is wrong or has expired, and keeps the original words folded below.
- Once a command was allowed from then on, Claude Code no longer asks when it runs the same one in the background or outside the sandbox: its rules hold the command only (measured on 2.1.354).
- The list of what a directory runs leaves out what a plugin starts besides hooks and MCP servers, such as language servers, and hooks inside skills.
- The agents Claude Code itself brings and those of plugins are not among the ones a Session can start as. When the file of a chosen agent is gone, Claude Code does not start and says so.

### Dev Note

`../chat-agent-sessions/tests/real-claude-errors.e2e.ts` runs the real `claude` command in the whole window against a scripted Messages endpoint on 127.0.0.1 (`tests/support/fake-anthropic.ts`), shut off from everything else, and makes it fail: a refused key, a rate limit, a server error, no answer, a dropped connection, and no sign-in. `../chat-agent-sessions/tests/real-claude-relogin.e2e.ts` mends a missing and a wrong key and goes on in the same conversation. Both cost nothing and run only with `OA_REAL_CLAUDE=1`.

`tests/real-glm.host.spec.ts` runs the whole flow on the real `claude` command through an Anthropic-compatible relay. It runs only with `OA_REAL_CLAUDE_GLM=1` on a machine whose Paseo configuration has the relay entry, reads that one entry, keeps it in a private daemon home that is removed afterwards, and writes evidence with the credentials replaced by `<redacted>`. It is not part of the default run. `tests/relay.host.spec.ts`, under the same condition, runs the shipped deployment on a real Host through that relay; `tests/support/glm-relay.ts` is what other suites use for it. The redaction replaces each value of the entry's environment and the host of each URL in it, exactly as written; it leaves a value shorter than eight characters, a host name that appears without its port when the URL has one, and a host name in other letter case, none of which the relay entry has.

To accept a release, run it once by hand on the release commit:

1. Check out the commit, use the pinned Node and run `pnpm install --frozen-lockfile`.
2. Put the `claude` command on `PATH`, and keep the relay entry in `~/.paseo/config.json` under `agents.providers["glm-opencodebay"]`. The test reads nothing else from that file.
3. Remove every `PASEO_*`, `DSH_*` and `OA_*` variable from the shell.
4. Run `OA_REAL_CLAUDE_GLM=1 pnpm exec vitest run packages/oa/agent-claude/tests/real-glm.host.spec.ts --maxWorkers=1`. It takes about three minutes.
5. Check that both tests pass, that the `oa-real-glm-evidence-*` directory in the temporary directory holds the steps, frames and daemon logs with every credential written as `<redacted>`, and that no other `oa-real-glm-*` directory is left.
