---
description: "The Models & CLI pages of the OpenAtelier settings."
kind: "package-reference"
---

# @openatelier/settings-models

English | [中文](README.zh.md)

## Summary

This private plugin fills the Models & CLI pages of the settings and keeps the model providers of every CLI: DeepSeek, Claude, Codex and reclaude.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Load it with the configuration editor, the credential store, the model adapters and the agents whose providers it keeps. It has no configuration of its own. The pages are `models`, `models.add`, `models.<CLI>`, `models.<CLI>.<provider>`, `models.<CLI>.new` and `models.<CLI>.place`; `cliSettingsPage(cliId)` of [`@openatelier/settings`](../settings/README.md) names the page of a CLI.

| What | Kept in |
|---|---|
| Providers of Claude and Codex | `suppliers`, `official` and `defaultSupplier` of the [`agent-claude`](../agent-claude/README.md) and [`agent-codex`](../agent-codex/README.md) entries |
| Organizations of reclaude | `suppliers` and `defaultSupplier` of the `agent-claude/reclaude` entry |
| DeepSeek's own provider | the `dsh-llm-deepseek-api-key` entry |
| Other providers of DeepSeek | `providers` of the `dsh-llm-pi-ai` entry |
| Order, notes, what is offered and the default of DeepSeek | the [`agent-directory-builtin`](../agent-directory-builtin/README.md) entry |
| Where a CLI is, its proxy and its variables | `place` of the `agent-claude`, `agent-codex` and `agent-claude/reclaude` entries |
| Which CLIs are off or removed, and what removed providers were called | `standings` and `formerSuppliers` of the [`agent-directory`](../agent-directory/README.md) entry |
| Keys, and variables whose names speak of a secret | the credential store; the entries hold their names |

Everything is written to the user's own layer of the configuration and is in effect for the next conversation without a restart.

`./client/looks` has the pictures, colors and names of CLIs and providers for other pages: `CliTile` and `ProviderTile` (`size` is 48, 42, 40, 38, 34, 28, 26 or 20 pixels), `cliColor`, `colorStyle` and `providerNameIn(ctx.locale, provider)`.

`ctx.cliSetup` (`./client/setup`) gets a CLI going from outside these pages: `add` takes a removed one back, `turnOn` offers one again, and `showProvider`, `showCli` and `showAdd` open the page the user has to fill something in on.

In each description `oaModels.follow` tells, a `standing` that is absent is the usual one, `off` is turned off and `removed` is removed. A removed CLI stays in the list, without its providers.

<a id="understand-the-implementation"></a>
## Understand the implementation

The Host half offers the Remote `oaModels`. `CliRegistry` reads one description of every CLI and follows changes made elsewhere, such as a hand in the file. Each kind of CLI has an adapter behind `CliProviders`: `PaseoCliProviders` for the agents of the Paseo daemon, `DeepSeekProviders` for the embedded one. Changes are made one after another. What an adapter does not know in a provider stays as it was written.

Removing a CLI stops the conversations that run on it, deletes what was written here and the stored keys, and then marks it `removed`; `Standings` counts beforehand how many conversations and scheduled tasks that concerns. No conversation is deleted, and the CLI on the computer is left alone. What providers were called is kept in `formerSuppliers` of the same entry, so that the conversations on them go on naming them. `cli-catalog.ts` lists the CLIs Paseo runs and this application does not yet.

A key never goes to the browser; the page gets its ends to show. A new key is stored under a name of its own before the entry names it, and is removed once nothing names it. A command to start a CLI with is checked on the Host: it has to be there, and so has its directory, which no two providers may share. `checkLaunch` starts the command as it is filled in, asks it for its version and who is signed in, and sends no message.

reclaude is a launcher of Claude Code whose providers are organizations: a code, and the folder with the sign-in, the settings and the conversations. The folder is reclaude's to decide: the page asks it for the code that is typed (`findOrganization`) and fills it in, and saving keeps the one reclaude names. Only where reclaude does not say does the folder the user types count. One command starts all of them; it is looked for, or named under `place`. None is brought along.

`endpoint.ts` looks at an endpoint before it is saved. Testing an address sends one request without a key, and any answer within 8 seconds counts. Getting its models sends the key to that address only and follows no redirect. Both go out from the Host, by its proxy. `presets.ts` lists endpoints many use; what is picked becomes an ordinary provider.

`more.ts` finds keys in what a settings file has besides the fields: such a file is refused, and one written by hand is shown with the key hidden. In the browser half `config-file.ts` writes the settings file of a provider from the form and reads it back; `file-text.ts` tells which line is wrong. A setting the CLI does not know, or that the conversation's mode decides, is kept and named under the editor.

`rules.ts` holds what both halves decide alike: the levels of each CLI, how a command line is split, and which addresses are taken. The browser half has one `ModelsModel` for all pages. It says at the first attempt to save what is wrong with a form, asks before a changed form is left, and shows a switch, an order or a removal at once, taking it back when the Host does not.

<a id="model-experience"></a>
## Model Experience

None, as the package only edits which connections and models a conversation can be started on.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The level a new conversation starts with is one for all models of a DeepSeek provider, since its adapters keep one for the route.
- Codex takes at most 272000 as the context window of a model it has no entry of, whatever is written.
- The presets are those of another application (cc-switch) and were not tried against their endpoints.
- A provider of Claude that starts another launcher of organizations stays where it is; nothing is moved to reclaude.
- Only the CLIs this application brings can be turned off, removed and added.

<a id="dev-note"></a>
### Dev Note

A method of the Remote must not have the name of a member of its namespace service, such as `remove`: the browser half then does not mount.
