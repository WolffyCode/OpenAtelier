---
description: "Cards in OpenAtelier conversations, drawn from command output and agreed code fences."
kind: "package-reference"
---

# @openatelier/chat-cards

English | [中文](README.zh.md)

## Summary

This browser plugin draws two kinds of conversation content as cards, and provides `ctx.chatCards` so that other plugins can add kinds:

- the output of commands, which the software reads by itself without the agent knowing;
- code fences an agent writes in an agreed form.

## Table of contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model experience](#model-experience)
- [Known limitations and deferred work](#known-limitations-and-deferred-work)
- [Dev note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The contract is `@openatelier/chat-cards/client/contract`. A kind of card is one `ChatCard<Data, Words>`:

| Field | Meaning |
|---|---|
| `id` | Unique, led by the package name |
| `locale` | The card's own dictionary, registered with `ctx.locale` first; a card that uses the shared parts spreads `partWords` of `src/client/locales.ts` into it |
| `fromCommand.read(run)` | Reads the data from a finished command; `undefined` when it is not such a command |
| `fromFence.language`, `fromFence.read(text, isWriting)` | Reads the data from a fence, also while it is being written; `text` shows plain lines, `undefined` shows the code |
| `View` | Draws the data; it gets `data`, `t` (words of its own dictionary), `actions`, `isWriting`, `laterMessages`, `run` (the command it was read from) and `notes` (sentences the agent adds in `oa-note` fences) |

`ctx.chatCards.register(card)` returns the function that takes it back. A second card with the same id or fence language throws, so a built-in kind is never replaced unnoticed. `actions` can only send a message as the user, open a file, and open a web page.

Data is untrusted: read fields with `src/client/model/fields.ts`, where a missing field or one of another type is absent. What the user answered is derived from `laterMessages`; nothing else is stored.

Each built-in kind has a directory of its own in `src/client/cards`, its words included:

| Kind | Read from |
|---|---|
| `choose`, one of a few options | An `oa-choose` fence with JSON: `question`, `detail` and `options`; an option has `name` and `summary`, and may have `icon`, `value`, `unit`, `caption`, `rating` (good, fair, bad), `recommended` and `points` (`kind` good, cost or bad, with a `text`) |

The shared parts are in `src/client/view/parts`: frame, heading, progress bar, two panes, lines that open, buttons, tag, place in a file, and numbered code.

<a id="understand-the-implementation"></a>
## Understand the implementation

| Place | Job |
|---|---|
| `src/contract.ts` | Public contract |
| `src/client/model/registry.ts` | The registry; each change makes a new `CardReader` |
| `src/client/model/turn-commands.ts` | Collects the finished commands of each turn from the recorded events; output over a million characters is not read |
| `src/client/model/command-line.ts` | Takes a plain shell line apart into programs and arguments; pipes, redirections and loops are left alone |
| `src/client/view/FenceCard.tsx` | Occupies the agreed languages of `conversation.chat.markdown.fence` |
| `src/client/view/TurnCards.tsx` | Occupies `conversation.chat.turnTail`; each kind shows its last command |

A card that throws while it is drawn leaves only its own place to the code, or to nothing.

<a id="model-experience"></a>
## Model experience

None. This package only changes presentation.

#### KV Cache effect

Prompts and cache keys stay as they are.

<a id="known-limitations-and-deferred-work"></a>
## Known limitations and deferred work

- Cards appear once the command and its turn have ended; there is none for a command still running.

<a id="dev-note"></a>
### Dev note

This package is private and not published.
