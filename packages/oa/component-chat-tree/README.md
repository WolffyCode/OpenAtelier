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

Choose **Agent conversation tree** in a new card or tab. Add a folder with **+** beside Projects. Click a conversation to focus its card, or Shift-click to open another card.


Conversations in no project are listed under **Conversations** in every tree. A conversation in a project is listed only in the trees that have the project, under it. Conversations are in the order you last sent them a message, whichever agent they are with; a new name, archiving or a finished reply does not move one.

Only the row under the pointer, last pressed or reached with the keys is lit. A conversation that is open on the canvas looks like the others.

Drag a conversation within its group to set a manual order. Drop it on empty canvas space to open another card, or on another conversation’s input to add a reference to the draft. Click a reference to open it beside that card.

Tree menus show action names, submenu arrows and check marks. **Copy** lists field names. Choose a field to copy its value. Use ↑ and ↓ to move, → and ← to enter and leave submenus, Enter to choose and Escape to close one level. With a conversation focused, Enter opens it and Shift+Enter opens it in a new card.

Choose **Select** from a conversation’s menu. Click to toggle another row or Shift-click to select a range. Choose **Archive** to archive the selection. The tree asks before stopping running conversations. Press Escape to leave selection mode.
## Understand the implementation

The `openatelier.chat-tree` component binds each tab to `@openatelier/chat-tree-model`. The model groups conversations, aggregates status and decides which actions are available. `src/client/adapter/` connects the model to the session, workspace and canvas services. `src/client/view/` renders the visible rows and sends user commands to the model.

## Model Experience

None, as the package only changes the browser presentation.

#### KV Cache effect

Prompt content and cache keys stay unchanged.

## Known Limitations and Deferred Work

- The adapter currently supplies ordinary conversations. Add notices for unsupported types when group chats and superagents arrive.
- The current source identifies conversations as DeepSeek and does not report missing directories. Use actual CLI and directory status when the services provide them.
- Only roots are listed. Decide how to show children whose parent is absent before enabling nested conversations.

### Dev Note

The package is private and is not published.
