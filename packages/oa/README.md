---
description: "Private identity, branding and protocol packages for OpenAtelier."
kind: "package-group"
---

# OpenAtelier

English | [中文](README.zh.md)

## Summary

The OpenAtelier desktop build uses private packages for application identity, browser presentation and agent protocol types. The [Web client](../../docs/subsystems/web-client.md) loads the brand plugin from the desktop profile.

## Table of Contents

- [Packages](#packages)
- [Dev Note](#dev-note)

## Packages

| Package | Role |
|---|---|
| [`backend`](backend/README.md) | Runs the paseo service and passes calls on to it. |
| [`backend-client`](backend-client/README.md) | Gives plugins of the interface the backend service. |
| [`backend-contract`](backend-contract/README.md) | Declares the types of the backend service. |
| [`oa-cli`](oa-cli/README.md) | The `oa` command. |
| [`agent-contracts`](agent-contracts/README.md) | Declares public agent services and Host registration types. |
| [`agent-directory`](agent-directory/README.md) | Routes Session operations through registered providers. |
| [`agent-directory-paseo`](agent-directory-paseo/README.md) | Adapts Paseo agents to the directory. |
| [`agent-claude`](agent-claude/README.md) | Describes Claude Code to the Paseo adapter. |
| [`agent-codex`](agent-codex/README.md) | Describes Codex to the Paseo adapter. |
| [`change-requests`](change-requests/README.md) | Reads, merges and reruns checks of the change requests in conversations. |
| [`identity`](identity/README.md) | Resolves channel names, data roots and the Host environment. |
| [`paseo-runtime`](paseo-runtime/README.md) | Manages private Paseo process resources. |
| [`power`](power/README.md) | Tells whether work runs and keeps the computer awake meanwhile. |
| [`ui-brand`](ui-brand/README.md) | Supplies the sidebar and blank conversation artwork and product copy. |
| [`hosts`](hosts/README.md) | Publishes the host list and host identity types. |
| [`shell`](shell/README.md) | Occupies the window and declares the stage and island slots. |
| [`canvas`](canvas/README.md) | Draws the canvas and cards; owns the component contract. |
| [`settings`](settings/README.md) | Shows the settings panel over the canvas. |
| [`settings-models`](settings-models/README.md) | Fills the Models & CLI pages of the settings and keeps the model providers of every CLI. |
| [`settings-usage`](settings-usage/README.md) | Keeps a ledger of every model call and fills the Usage pages of the settings from it. |
| [`settings-roles`](settings-roles/README.md) | Fills the Agent roles pages of the settings. |
| [`settings-general`](settings-general/README.md) | Fills the General page of the settings. |
| [`settings-appearance`](settings-appearance/README.md) | Fills the Appearance page of the settings: the interface theme, fonts and sizes, and how code is drawn. |
| [`settings-shortcuts`](settings-shortcuts/README.md) | Fills the Shortcuts page of the settings. |
| [`settings-host`](settings-host/README.md) | Switches the host the settings show and fills its Overview page. |
| [`settings-about`](settings-about/README.md) | Fills the About page of the settings: the version, updates and the works used. |
| [`search`](search/README.md) | Opens the search panel over the canvas, one tab per provider. |
| [`notices`](notices/README.md) | Takes every notice and keeps what the notice center and the bell draw. |
| [`component-browser`](component-browser/README.md) | Registers the browser component kind and provides the `ctx.browser` service. |
| [`component-chat`](component-chat/README.md) | Registers the conversation component kind. |
| [`chat-tree-model`](chat-tree-model/README.md) | Owns conversation relationships and per-tab directory state. |
| [`component-chat-tree`](component-chat-tree/README.md) | Connects canvas tabs to `chat-tree-model` through `adapter/` and renders the conversation tree in `view/`. |
| [`component-editor`](component-editor/README.md) | Registers the file component kind, which no grid offers, and provides `ctx.editor`. |
| [`component-files`](component-files/README.md) | Registers the file tree component kind and provides `ctx.files`. |
| [`file-picker`](file-picker/README.md) | Asks the user for files or a folder in one dialog; provides `ctx.filePicker`. |
| [`component-terminal`](component-terminal/README.md) | Registers the terminal component kind and provides `ctx.terminal`. |
| [`chat-composer-model`](chat-composer-model/README.md) | Provides the model picker, workspace choices and keyboard hints for embedded chats. |
| [`chat-agent-sessions`](chat-agent-sessions/README.md) | Shows the conversations of the agent directory in the interface every conversation uses; provides `ctx.agentSessions`. |
| [`chat-content-embedded`](chat-content-embedded/README.md) | Renders DSH conversation content; converts Session ids. |
| [`plugin-market`](plugin-market/README.md) | Finds, installs and updates interface plugins, and fills their pages of the settings. |
| [`agent-market`](agent-market/README.md) | Lists skills, MCP servers and plugins for agents, fetches them, and draws their page of the settings. |
| [`chat-cards`](chat-cards/README.md) | Draws command output and agreed code fences as cards; provides `ctx.chatCards`. |
| [`dsh-open-bridge`](dsh-open-bridge/README.md) | Takes DSH right-sidebar open requests. |

## Dev Note

All packages remain private. `identity` and `ui-brand` ship with the desktop application. The seven canvas packages join the desktop package set together with their behavior. `agent-contracts` has types only and ships nothing.
