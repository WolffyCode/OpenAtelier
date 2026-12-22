---
description: "Embedded DSH conversation content for the OpenAtelier conversation component."
kind: "package-reference"
---

# @openatelier/chat-content-embedded

English | [中文](README.zh.md)

## Summary

The browser plugin renders local DSH Sessions inside conversation cards.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Convert ids only with `toOaSessionId` and `toDshSessionId`; never assert one brand as the other. Projects that use them reference `tsconfig.ids.json`, not the browser project.

## Understand the implementation

The mounted body retains the conversation facet. The card registers `conversation.composer.bar.view` and sets `composerOwnsWorkspace` so the draft location strip owns workspace selection. Choosing another directory opens `workspace.picker` with `addOnly`. Both routes use the card picker to transfer the draft through `ctx.chatComponent.switchWorkspace`. A newer pick supersedes a selection that has not started writing and waits for any write already in progress. Keyboard focus follows explicit canvas requests from the moment the body mounts, to the composer of that card; a Session open in several cards has one composer per card over one draft. When another conversation takes the place of the one shown, its composer is a new one: it takes the keyboard if the card's composer had it, and never from another box or card. A word being spelled with an input method ends first; the draft, with its caret or selection, and the tab move after it. A change of directory begins with the directory given, also by a system chooser, before its workspace exists. The new conversation is first set to everything the old one is set to: agent, connection, model, strength, mode, planning and the agent's switches, and what the built-in agent keeps on its own Session. All of it is read back there before the tab changes, and a setting changed meanwhile is taken along again until none was; when a part is missing, the directory stays, nothing is sent and the notice names the part (`carried-settings.ts`). What the user sends before it is through waits, shown as being sent, and leaves once from the new conversation (`directory-change.ts`); a change that fails leaves it in the input, unsent. A body leaving lets go of its Session only after the render that removed it, so a tab moved to another card keeps the live Session. Text typed while a Session was being made becomes its draft through `adoptDraft`.

As a content provider it also takes references for **Add to chat…**: `attach` adds them to the draft of a Session this window holds, after what is there, and `canAttach` says whether that draft takes them now (not while it is sending, nor for a Session this window does not hold).

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- This provider handles local Sessions only. Remote hosts require a separate provider.

### Dev Note

The package is private and is not published.
