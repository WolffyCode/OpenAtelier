---
description: "OpenAtelier handler of DSH right-sidebar open requests."
kind: "package-reference"
---

# @openatelier/dsh-open-bridge

English | [中文](README.zh.md)

## Summary

This private browser plugin receives right sidebar navigation requests while the canvas owns the window.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The plugin registers one open handler with `ctx.sidebarRight`. Disposing it restores the sidebar’s own navigation and availability checks.

## Understand the implementation

The handler captures the current canvas and the chat component matching the initiating Session. It logs those IDs, the entry kind and the trigger to the browser console without logging addresses or content. An address goes to the canvas from that chat component as the scene the chat component's `sceneOfAddress` names (a code file, a document, an image, a web address, a plan or a sub-agent), so it follows the chat tab's link rule for it, and the canvas reports when nothing can show it. A request for a browser tab with an address counts as a web address. A link asked for beside (⇧-click or middle click, which DSH sends as `preferNewPane`) opens with `alwaysNew`, a new card whatever the rule. A link the pointer is on reaches the canvas's `pointLink` as the chat tab and the link's scene, so the canvas draws its line, and `undefined` when the pointer leaves. Any other harness resource, content request or tab request gets a localized notice through the shared notification service.

The Host checks a file address against the initiating Session's directory first, and the canvas gets the absolute path. An address that turns out to be a folder takes the folder scene instead, once the Host lists it under that directory. A file with a line goes to it once shown; with the file in several cards, once the user has picked one. The jump uses `ctx.editor`: without the file component only that step is missing, and every other link works.

The plugin registers a kind of its own, `openatelier.plan`, that shows one plan. Its tab keeps only the address. A submitted plan is read from the Session's log and one waiting for approval from `ctx.agentSessions.planReviews`, so it is there again after the canvas was switched or the window reloaded. One that was answered or cannot be read says that the plan has already been handled. The tab is for reading; approval stays in the conversation.

A second kind, `openatelier.scheduled-task`, shows the detail of one scheduled task, drawn by DSH's `schedule.task` factory. Its tab keeps only the task's address, one task has one tab, and deleting the task there closes it.

Where a turn failed with `login-required`, the plugin adds a button that opens a terminal beside the conversation with the connection's `signIn` line left at the prompt; the user submits it. Without a terminal component, without that line, with one no prompt can hold, once somebody signed in, or while the composer's place says it already, there is no button. The plugin reads and keeps nothing of the account.

With the terminal component installed, a command in a conversation offers **Open in terminal** and **Run again** in its context menu. The latter only leaves the command at the prompt for the user to press Enter. It is disabled, with the reason, for a command of several lines or with invisible characters. When no terminal opens, the reason the terminal component gives is shown.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- Of the tab requests only a browser with an address is taken; every other tab kind is reported as unavailable.
- A plan waiting for approval cannot be read while its conversation's card is closed, so its tab also says it was handled; the text returns once the conversation is open again.
- A folder link opens a new tree instead of locating the folder in one that is open.

### Dev Note

The package is private and is not published.
