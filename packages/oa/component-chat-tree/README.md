---
description: "Project and conversation tree for OpenAtelier canvas tabs."
kind: "package-reference"
---

# @openatelier/component-chat-tree

English | [中文](README.zh.md)

## Summary

Each canvas tab keeps its own project list and expansion state. Conversations without a project appear in a separate section.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Choose **Conversation tree** in a new card or tab. Add a folder with **+** beside Projects.

Each tree keeps one conversation card of its own. The first conversation you click opens it to the right of the tree, and later ones open in it, right of its current tab. Once it is closed, the next click opens another. A conversation already open on the canvas is gone to, and the canvas asks which card when several show it. New conversations follow the same rule: one in that card with nothing written yet is used, moved to the project you clicked. Shift-click or middle-click opens a new card this once. The card’s **Links** panel changes the rule to a new card each time, or to a card you pick.

Resting on a conversation marks the card and tab it opens in, outlines where a new card would go, and shows the minimap when that is out of sight. **Open conversation** in its menu offers the default place, a new conversation card and every conversation card on the canvas.

The dot at an icon’s bottom right is the conversation’s state. A folded parent or project shows the most pressing one inside it, and the detail card names the conversations.


Conversations in no project are listed under **Conversations** in every tree. A conversation in a project is listed only in the trees that have the project, under it. Conversations are in the order you last sent them a message, whichever agent they are with; a new name, archiving or a finished reply does not move one.

Only the row under the pointer, last pressed or reached with the keys is lit. A conversation that is open on the canvas looks like the others.

Drag a conversation within its group to set a manual order. Drop it on empty canvas space to open another card, on a conversation card to open it there, or on another conversation’s input to add a reference to the draft. Click a reference to open it beside that card.

Tree menus show action names, submenu arrows and check marks. **Copy** lists field names. Choose a field to copy its value. Use ↑ and ↓ to move, → and ← to enter and leave submenus, Enter to choose and Escape to close one level. With a conversation focused, Enter opens it and Shift+Enter opens it in a new card.

Choose **Select** from a conversation’s menu. Click to toggle another row or Shift-click to select a range. Choose **Archive** to archive the selection. The tree asks before stopping running conversations. Press Escape to leave selection mode. Restoring one conversation from Archived opens it or reveals its existing card. Children restored with it stay in the tree. Undoing an archive restores the list without opening cards.
## Understand the implementation

The `openatelier.chat-tree` component binds each tab to `@openatelier/chat-tree-model`. The model groups conversations, aggregates status and decides which actions are available. `src/client/adapter/` connects the model to the session, workspace and canvas services. `src/client/view/` renders the visible rows and sends user commands to the model.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The adapter currently supplies ordinary conversations. Add notices for unsupported types when group chats and superagents arrive.
- Missing directories are not reported. Show them when the services provide directory status.
- Only roots are listed. Decide how to show children whose parent is absent before enabling nested conversations.

### Dev Note

The package is private and is not published.
