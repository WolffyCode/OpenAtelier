---
description: "Lists skills, MCP servers and plugins for agents from public or private sources, and fetches them for the user."
kind: "package-reference"
---

# @openatelier/agent-market

English | [中文](README.zh.md)

## Summary

This private plugin lets a user find skills, MCP servers and plugins for agents, and add them to one Host. Its Host half reads the sources and fetches packages; its browser half draws the Agent market page of the settings. What was added is kept by [`agent-directory`](../agent-directory/README.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

| Option | Meaning |
|---|---|
| `sources` | The sources a new Host starts with, in their order: `id`, `name` as one text or one per language with `en`, `url` and `kinds` |
| `refreshMs` | How old a listing may be when the page opens, and how often newer versions are looked for |
| `maxBytes` | The largest package that is fetched |
| `stallTimeoutMs` | How long nothing may arrive before fetching is given up |

A source is an `https` address the user picks kinds for: `skill`, `mcp` or `plugin`. Four shapes are understood:

| Shape | Recognized by |
|---|---|
| Plugin marketplace of Claude Code | `.claude-plugin/marketplace.json` in a repository |
| Plugin marketplace of Codex | `.agents/plugins/marketplace.json` in a repository |
| Repository of skills | Folders with a `SKILL.md` |
| Registry of MCP servers | The `/v0.1/servers` interface of the public registry |

Other browser plugins get what is on the Host from `ctx.agentMarket`, which also opens one of these things (`@openatelier/agent-market/client/contract`); `@openatelier/agent-market/client/parts` draws their pictures and tells which agents can use them.

Fetching a repository needs `git` on the Host. A private one is read with the login that `git` has there; no account is kept here.

<a id="understand-the-implementation"></a>
## Understand the implementation

| Place | Job |
|---|---|
| `src/host/source-store.ts`, `catalog.ts` | The user's sources, and the last listing of each on disk |
| `src/host/source-reader.ts` | Tells which shape a source has and reads it |
| `src/host/repository-listing.ts`, `registry.ts` | Read the entries of a repository and of a registry |
| `src/host/git.ts`, `unpack.ts` | Fetch the needed files of one commit and write them to a folder |
| `src/host/fetching.ts` | Turns an entry into something `agent-directory` can keep |
| `src/host/market.ts` | Joins these into the one state every window follows |
| `src/client/market-model.ts` | The state of the page in one window |
| `src/client/things.ts`, `reach.ts` | Join entries with what was added, and tell which agents can use one |

Nothing of a package runs while it is listed, fetched or unpacked. `git` only brings the contents of files to a bare repository, with hooks off and no address of the user's settings put in place of the one asked for; this package writes the files itself. Paths and links that lead out of the package, more than 20,000 files and packages over `maxBytes` are refused before anything is written. Only `https` addresses are fetched, and a redirection to anything else or to the Host itself ends the fetching. A source on the Host itself may use `http`.

No source is asked for anything before the user opens the page, except for newer versions of what was added.

Adding leaves a package turned off. A newer version is fetched aside and compared with the one in use. It takes its place at once when it runs, reaches and allows the same; otherwise the user sees the difference first.

An entry that cannot be used is not listed: a plugin that is fetched by a command, a plugin with nothing but account connections of ChatGPT, and a server that comes only as a container image or an `mcpb` file.

The sources, listings and pictures are kept under `$OA_DATA_ROOT/oa/market`.

<a id="model-experience"></a>
## Model Experience

None, as what is added stays turned off and reaches no Session through this package.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- What each agent uses is not chosen here. The Agent roles page gathers them into sets, which no agent is given yet.
- No agent takes single skills yet, so the page names every agent as not connected for them.
- A registry finds servers by name alone and gives no total, so the page shows none.

<a id="dev-note"></a>
### Dev Note

The package is private and is not published. Its tests serve repositories and a registry from this computer and reach no network.
