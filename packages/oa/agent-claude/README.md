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

Load the module after `@openatelier/agent-directory-paseo`, list `claude-code` among the directory's agents, and enable the `claude` provider in the Paseo runtime. Set `configDirectory` when the runtime gives Claude Code its own `CLAUDE_CONFIG_DIR`. List other endpoints that speak Anthropic's API under `suppliers`: an id, a name, the address, the models and the name of the key in the credential store. The key itself is never in the configuration. A connection can instead name a `launch`: the path of another command that starts Claude Code, such as a launcher for several accounts, its first `arguments`, and the `configDirectory` that command has Claude Code use. Both paths are absolute or begin with `~/`. It takes no address or key, since the command has a sign-in of its own. An address on this machine needs no key. The Host tells of a connection with a mistake in it, such as a missing command or directory, and does not start it; the others go on.

Every connection may also set, per model, the level a new Session starts with (`defaultStrength`), the models that stand for Anthropic's families (`aliases`: `opus`, `sonnet`, `haiku`, `fable` and `subagent`), the tools Claude Code may not use on it (`disallowedTools`), variables its process starts with (`environment`, each with a `value` or the name of a `credential`), and further settings as the text of a settings file (`settings`), which hold no key. The settings go to Claude Code as `--settings`, over the user's own files, without `permissions.defaultMode`, since the mode is the conversation's. `official` takes both too. `keyVariable` names the variable the key of an address goes in. `defaultSupplier` names the connection every new conversation starts on, or `official` for the user's own account. It holds whatever was picked last and while something is wrong with the connection, which then shows. A connection with `enabled: false` is offered to no new conversation, while the ones on it go on. `official` says the same of the user's own account, which is offered only with `enabled: true`, and may name the models offered on it. With an address, every family without an alias gets a model of the table: the one of that family, else `fallbackModel`, else the first. A model's `contextWindow` reaches Claude Code as `CLAUDE_CODE_MAX_CONTEXT_TOKENS` when its process starts, except for Anthropic's own models. `place` says where the CLI is and what every Session of it gets: the path of its command (`command`, looked for in the search path when absent) and variables (`environment`, a proxy among them, written as a connection's are), and another configuration directory for it (`directory`). A change of any of these is in effect without a reload; [`@openatelier/settings-models`](../settings-models/README.md) edits them. Without the module, existing Claude Code Sessions stay listed with the reason they cannot be used.

## Understand the implementation

New Sessions start in `bypassPermissions`, which asks for nothing, unless the user chooses another mode. A conversation taken over from the terminal starts in `default`, which asks. Paseo's own default, `auto`, lets a classifier approve on the user's behalf. Measured on Claude Code 2.1.354 (`tests/real-glm-modes.host.spec.ts`): `default` asks before a change of a file, a command that changes something, a file read outside the directory, also by a command, and a search of the web; reading in the directory and commands that only read there are not asked about. `acceptEdits` changes files of the directory unasked, also with a plain command such as `touch`, and still asks before other commands and before reading outside the directory.

Paseo 0.22.4 drops some of a call's input from the detail it shows. The module reads it from the request itself, also for a subagent's: a shell command that runs in the background or outside the sandbox and an Edit that replaces every match say so. The number of matches is not given, since Claude Code counts them when it runs. The module knows the fields that the view of each tool shows. Any other field, or one with a value whose meaning is not known, is named with its value, and a tool without such a view is shown with its whole input. The fields of an MCP tool mean what its server says and are shown with its whole input. Any of these can be approved for the one call, never by a rule or a change of mode. A command shown other than the input has it can only be refused.

Claude Code suggests permission rules with a request. They are offered for the Session, and for the project when Claude Code would save them itself, in the project's local settings. A rule without content covers every call of its tool, and names that tool in `wholeTools`. Commands that only exist in Claude Code's own terminal interface are carried out by OpenAtelier or left out.

The account comes from the Auth row of the daemon's diagnostic, which runs up to the rows the daemon appends. Only one Auth row whose whole value is JSON with a boolean `loggedIn` counts, apart from the one line the daemon adds because the command exits 1 when signed out. Any other output reads as unknown. A sign-out is not told either where a key may come from something the check leaves out: a variable or a setting the user has Sessions started with, or a settings file of the project (`mayHaveKey`). A file that cannot be read counts as such.

When a program drives Claude Code it skips its own trust question, so the hooks, MCP servers and plugins of the directory run at once, and so do the commands its settings name, such as `apiKeyHelper`. Paseo leaves it at that, and so does OpenAtelier.

Claude Code loads agent plugins as a whole from their directories, and works in further directories given with `--add-dir`. A Session can start as an agent of the user or the project (`--agent`), found as Claude Code finds them: upward to the repository's root, the nearest of a name first. Its file may ask for a permission mode (`fileModeId`). A Session started as the agent does not take it: Claude Code goes by the mode the daemon gives it on the command line (measured on 2.1.353 for every mode). It is different when a Session hands work to the agent as a subagent, which Claude Code may do with every agent of the user and the project. Measured on 2.1.353 in a Session that asks: with `acceptEdits` the subagent changes files unasked and asks for other commands, with `auto` it asks for nothing and a classifier decides, with `dontAsk` it is refused what would be asked for, and with `plan` or `bypassPermissions` it asks for everything. Claude Code's documentation says that `bypassPermissions` applies, so it is marked like the first two (`mayActUnasked`), as is any mode not known here, in the choice and in what widens the directory's permissions. Fallback models are given with `--fallback-model`.

Claude Code skips a settings file it cannot read without a word when a program drives it. The module checks the user's and the project's files itself, and names each one that is no JSON or has a part of the wrong shape.

A question is keyed by its full text, as Claude Code reads the answers. Several answers to one question are joined into one text.

An endpoint may not know Anthropic's model names. Measured on Claude Code 2.1.354 against a scripted endpoint: the conversation, its built-in subagents, compaction and the summary of a fetched page all take the Session's model, but a subagent the model gives a family name goes out as `claude-haiku-5-5` and the like. `aliases` replaces those names.

For a connection with a command, the runtime's plugin drops the command the daemon found and starts the connection's own with the daemon's arguments, so the permission mode, the settings of the start and the Session to go on with stay as they are. The module gives it the user's name (`USER`), which the daemon does not have and without which a launcher may not find its keychain entry. The command is started for a message, and when the user asks whether it works, never to look ahead: it may be a launcher that goes online with the user's account. So the catalog takes a connection whose command and directory are there as one that works, and the interface tells nothing against it. `checkCommand` is what the user's question runs. It asks for the version and `auth status`, with the variables the Sessions get. A command that fails, says something else or does not answer in time reads as `command-failed`, one that says itself that nobody is signed in as `signed-out`, and one that names another configuration directory than the deployment does as `directory-mismatch`; the log names neither path. Each question to the command (`bounded-command.ts`) is over after 30 seconds, or once nobody waits for it, and then ends the process group it was started as, since a launcher may keep Claude Code as a child and pass no signal on. The directory itself is checked before each start, like the command. The user's agents and settings are read from the connection's directory. The commands the command knows are read once it works on a turn; before that the ones OpenAtelier carries out and those of its plugins are offered. Sessions made in a terminal with the command are listed from its directory as well, by id, title, directory and time (`kept-sessions.ts`; what was said in them is neither parsed nor passed on), and go on with that connection. A conversation stays among the connections that share a directory; to another one it can only be carried as text, in a new conversation.

`@openatelier/agent-claude/reclaude` registers reclaude, a launcher of Claude Code, as an agent of its own by the same description (`ClaudeIdentity`). Its `suppliers` are organizations, each with an `organization` code and its `directory`; the command is one for all of them, `place.command` or the one found by its name. It has no account besides them (`hasOwnAccount`), and the runtime runs it as a provider derived from `claude`, so the two never take each other's Sessions. Everything on an organization is started as `reclaude --org <code> cli …`, written once in `organizationLine`; without the code reclaude would run on its default organization, so it is never started without. reclaude itself decides which folder an organization is in. `organizations` asks it (`status --check --json`, which only looks) and that folder stands in for `directory` as soon as it is known. An organization it does not have, one this computer may no longer use and a reclaude too old for `--org` are told as a `problem` and an `obstacle`; an answer that does not come speaks against nothing. reclaude is asked when the user fills in a code or wants to know whether an organization works, and before a message until it has said where the organization is. It is not started to see whether it is installed, for its models or to save an organization; the models are those of the configuration.

The model calls of a Session are read from its transcript and from those of its subagents in `<Session>/subagents` (`src/calls.ts`, checked with 2.1.354). Claude Code writes one call as several lines with the same `message.id` and the same usage, so the id is what a call is known by, also in the copy it goes on in after going back. Only numbers, times, ids and the names of models are taken; what was said is passed over without being decoded.

## Model Experience

None, as the module only describes Claude Code to the adapter.

#### KV Cache effect

Prompts and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The account status comes from the JSON `loggedIn` field of `claude auth status`, which Paseo appends to its diagnostic. Any other output reads as unknown. Signed out was checked with the real command, 2.1.354, in a configuration directory of its own; signed in only with synthetic output.
- `claude auth status` (2.1.354) does not see every key. It reports a sign-out for a token or key in the `env` of a project's settings, also when it is asked in that project, and for a project's `apiKeyHelper` when it is asked elsewhere, as the daemon does. A Session there runs all the same, so the module looks into the settings itself and tells of no sign-out where they name a key. A key in the user's own settings is seen.
- The daemon gets no key from the environment of the Host, so one set only in a shell neither counts as a sign-in nor reaches a Session.
- When a relay refuses its key, Claude Code itself says `Not logged in · Please run /login`. The conversation says instead that the key is wrong or has expired, and keeps the original words folded below.
- Once a command was allowed from then on, Claude Code no longer asks when it runs the same one in the background or outside the sandbox: its rules hold the command only (measured on 2.1.354).
- The list of what a directory runs leaves out what a plugin starts besides hooks and MCP servers, such as language servers, and hooks inside skills.
- The daemon looks for the `claude` command also for a connection with a command of its own, and decides by that one's version whether MCP servers can be given. Without it on the `PATH`, no connection can be used.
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
