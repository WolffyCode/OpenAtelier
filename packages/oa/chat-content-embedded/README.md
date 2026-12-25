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

The mounted body retains the conversation facet. The card registers `conversation.composer.bar.view` and sets `composerOwnsWorkspace` so the draft location strip owns workspace selection. Choosing another directory opens `workspace.picker` with `addOnly`. Both routes use the card picker to transfer the draft through `ctx.chatComponent.switchWorkspace`. Keyboard focus follows explicit canvas requests from the moment the body mounts, to the composer of that card; a Session open in several cards has one composer per card over one draft. When another conversation takes the place of the one shown, its composer is a new one: it takes the keyboard if the card's composer had it, and never from another box or card. A word being spelled with an input method ends first; the draft, with its caret or selection, and the tab move after it. A change of directory begins with the directory given, also by a system chooser, before its workspace exists. From then until it is through the conversation is locked (`directory-change.ts`): nothing can be sent by a key, a button or a command, the toolbar cannot be used, and a line below the composer says why, while text can still be typed. It does not begin either while a setting, command or message is still under way, and the directory button is disabled then. The new conversation is first set to everything the old one is set to: agent, connection, model, strength, mode, planning and the agent's switches, and what the built-in agent keeps on its own Session. All of it is read back there before the tab changes; when a part is missing, the directory stays and the notice names the part (`carried-settings.ts`). Another directory given meanwhile is refused. A change that takes longer than 20 seconds is given up: the conversation is unlocked in its directory with its text and settings, and an answer that comes later changes nothing. Nothing is sent by itself afterwards; the user presses Send. A body leaving lets go of its Session only after the render that removed it, so a tab moved to another card keeps the live Session. Text typed while a Session was being made becomes its draft through `adoptDraft`.

The model menu shows the CLI, provider, model and effort side by side. Choosing an effort or a model without effort closes it. **Show official** in **Advanced** defaults to off. The browser stores the preference in `oa.composer.showOfficial`. The active account stays visible, as does the official provider when no other provider can be used. Browsing leaves the conversation’s account unchanged until a model or effort is selected.

On the tray above the draft one line says that somebody else goes on with the conversation, or why they could not, with what can be done about it (`composer/Handover.tsx`). While the menu is open, its foot says so instead. In a card of 340 pixels or less the efforts lie in a row below the other three columns.

The attachment menu includes plan mode. When enabled, the plan label beside the approval mode turns it off. In a started conversation, the ring opens context usage and available totals. The directory label is read-only.

As a content provider it also takes references for **Add to chat…**: `attach` adds them to the draft of a Session this window holds, after what is there, and `canAttach` says whether that draft takes them now (not while it is sending, nor for a Session this window does not hold).

A conversation the registry holds (`holds` of [`chat-composer-model`](../chat-composer-model/README.md)) has its composer taken over through DSH's `conversation.composer` chain (`held/`), after the bars of a subagent's and of an archived conversation. A started one shows a line that says what is missing, with the button that helps and, where another provider takes it, the picker at its providers. A blank one shows each CLI with the step it lacks. The composer stays mounted, so its text is there again. A started conversation is blocked as well, so nothing else sends to it, and the line of its failed turn offers no button. The sign-in happens in a terminal, so the account is looked at every five seconds for ten minutes after the user went there, and whenever the window is focused (`held/sign-in.ts`), also for one a conversation is to go to. The keyboard returns to the composer of the card it was put right from.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- This provider handles local Sessions only. Remote hosts require a separate provider.

### Dev Note

The package is private and is not published.
