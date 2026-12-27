---
description: "Conversation component for OpenAtelier canvas cards."
kind: "package-reference"
---

# @openatelier/component-chat

English | [中文](README.zh.md)

## Summary

The browser plugin registers conversation cards and owns Workspace navigation when `hostNavigation` is enabled.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

This package owns the browser service `ctx.chatComponent` for conversation target registration, content providers and the set of Sessions on the canvas. Its public types live in `./client/service`.

The chat component declares `CHAT_SCENES` and their targets in `./contract`. The `sceneOfAddress` function in `./client/link-scenes` distinguishes code files, documents, images, web addresses and sub-agents. A package that adds a conversation target kind merges it into `ConversationTargetMap` and registers it through `ctx.chatComponent.registerTargetType`. A content provider registers through `registerContentProvider` and renders `oa.chat.content` under its id. It also renders `oa.chat.beginning`, the list slot for other ways to begin an empty conversation; this package puts taking over a conversation from a terminal there.

Open Recent sessions from the Sessions button on the bars; the panel hangs off the button's bar, against the window edge on its side, and the button turns an arc while a Session runs. The list matches Session titles and Workspace names locally. Message search adds other matches after the local results when enabled. Under Archived, Unarchive opens the Session after restoration succeeds and closes the panel. A failed restoration keeps the panel open with the error. Choosing a Session already on the canvas reveals its original card, including a closed card. The plugin also gives the search panel its conversations tab: the Sessions open in cards on the canvas shown, running and replied ones first, each with how many cards show it there; ↩ asks「Which card?」among the cards it is open in, or opens it in a new card beside the focused one.

## Understand the implementation

The chat icon of a grid tab makes a blank Session in the workspace of the conversation the user was in, else the default one, and the tab turns into its conversation. Each open conversation holds its local Session state across tab changes. While a card is in sight (`ctx.canvas.view.visible`), every conversation tab in it keeps its Session's history connected, the tabs it does not show too, so switching to one or the tab left after one is dragged out shows its history at once; a card that leaves the view lets go of them three seconds later (one coming back within that keeps them), and a closed tab or card, or another canvas shown, lets go at once. Closing a conversation's tab never stops its Session, so the conversation reports no unfinished work and closes without asking, even while its agent is on its turn. New conversations and Workspace switches share a queue per Workspace. They skip reserved Sessions and tabs on every canvas, including closed cards and recoverable canvases. A blank Session that was left and is used again for a new conversation is first set back to what a new one has, by the claiming provider's `resetBlank`; when that cannot be confirmed, another Session is made. `ctx.chatComponent.switchWorkspace` keeps the draft in its original Session until the Host accepts the new target. Picks on one tab run in order. Cancellation or refusal releases the reservation and leaves the draft where it is; a write accepted after a cancellation is taken back. Content appears only after all registered providers respond and exactly one claims the target; a provider that knows at once answers through `claimNow`, and then the content appears in the same render as its tab. While the Host makes a new Session, its tab shows an input at once; what is typed there goes to the claiming provider's `adoptDraft` as soon as the Session exists, so the card's own input shows it. Set `contentResolveTimeoutMs` to change the three-second deadline. A chat tab's right-click menu starts with the conversation's own actions, taken from DSH's Session menu (pin, rename, mark as unread, fork, copy the Session ID, archive) with their keys; actions that open a submenu stay in DSH's own menus. What a conversation is doing is worked out once from the Session status table, `ctx.uiSession.sessionStatus`: an error first, then waiting on the user (a permission or a question with choices), then a reply not yet seen, then running, counted from when this window first saw the run; its tabs report it to the canvas as their `status`, and the chat notices read the same table. While a conversation's open tab is read only (the canvas's `isReadOnly` on its tab state: offline or archived), its input gives way to the card's strip through DSH's `conversation.composer` chain, what was typed staying in it, and selecting its text offers nothing (no 「引用文本」), while it can still be copied; both read the one set of read-only conversations.

A file's **Add to chat…** (the shared file menu of a conversation, through `ctx.referenceChatTargets`) lists the conversations open on the canvas shown: the one that last took a file this way in this window first, then the one the focused card shows, then the others from the card on top down, each conversation once, and **New conversation** last. A conversation whose draft cannot take a file now is listed but disabled, and one whose backend is out of reach (the canvas's `isOutOfReach` of its tab's status) is listed disabled with **Offline** on its right. The file goes into the picked conversation's draft, unsent, through its content provider's `attach`, and the canvas brings its tab to the user with the keyboard in its input; a new conversation opens beside the focused card, in the workspace of the conversation the file came from, and takes the file once its Session exists. A content provider says whether a conversation's draft takes references now with `canAttach`. Files dragged in from the system light a chat card with **Into the input of “…”** and go into its input; a card whose backend is out of reach does not light, takes nothing, and letting go there shows **Backend offline. Add files once it’s back** on the hint bar; files let go on the empty canvas get the same choice of conversation under **Add to chat…**.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- A missing target plugin leaves the saved target intact. Reinstall its provider to use the conversation.

### Dev Note

The package is private and is not published.
