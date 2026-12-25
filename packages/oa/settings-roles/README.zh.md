---
description: "OpenAtelier 设置里的“agent 角色”和“agent 预设”各页。"
kind: "package-reference"
---

# @openatelier/settings-roles

[English](README.md) | 中文

## 概述

这个私有插件填设置里“agent 角色”和“agent 预设”的各页。一个角色是一整套有名字的系统提示词、skills、MCP 服务器和插件。预设定的是新对话先用哪个角色：分全部目录和单个目录，按 CLI 设，也能细到模型提供方。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

不用配置。角色由 [`@openatelier/agent-directory`](../agent-directory/README.zh.md) 保存，能带的东西来自 [`@openatelier/agent-market`](../agent-market/README.zh.md) 的 `ctx.agentMarket`。CLI、模型提供方和它们的图标来自 [`@openatelier/settings-models`](../settings-models/README.zh.md)。页面有 `agent-roles`、`agent-roles.<角色>`、`agent-roles.new`、`agent-presets` 和 `agent-presets.<目录>`。

<a id="understand-the-implementation"></a>
## 理解实现

### agent 预设

后台那一半提供 Remote `ctx.oaRolePresets`。它把用户设的、有哪些 CLI、全部对话的目录合在一起，对每个 CLI 和模型提供方说出新对话会先用哪个角色、从哪来的、这里没设的话会是谁。由 `@openatelier/agent-directory/role-choice` 的 `roleOfSeat` 判断，页面从不自己算。改动交给 `ctx.oaAgentRoles`。

有过对话的目录，或者用户加进来的，会列出来。没放进项目的对话所在的目录是软件自己的，不列，由 [`@openatelier/chat-composer-model`](../chat-composer-model/README.zh.md) 的 `isUnassignedWorkspace` 认出来。同一个 Git 仓库的几个工作区都算主工作区那一个。`repository.ts` 读仓库自带的 skills、MCP 服务器和 agent。MCP 服务器要用户看过它运行什么才带上；它的指纹跟着声明变，变了会再问。用户来看目录时，由 `look` 把这些文件重读一遍。

CLI 或提供方移除后，给它设的一起去掉：模型页标成 `removed` 的 CLI，或者 CLI 的清单里已经没有的提供方。停用的留着设过的，只是不列。

`PresetCard` 是唯一的一种卡片，CLI 和目录都用它，尺寸只写在 `Presets.module.css` 一处。

DeepSeek 卡片上的工作方式就是 DSH 自己的默认 agent 预设，读写都在 DSH 存它的地方，所以现在就管用。

### agent 角色

这几页共用一个 `RolesModel`。正在填的角色在保存之前只在这个模型里，离开它的页会先问一句。打开页面时角色就带着的排在清单前面，之后不挪位置，所以开开关关时什么都不会动。会运行命令的，打开开关后在名字下面那一行写明，保存以后不再写。

`limitsOf` 写出哪些 agent 用不上一样东西，或用不上里面的哪部分。整类都还没接的 agent 不写。

`NotConnected`（在别的每一页上）和角色页的底部画的是同一句文案 `notConnected`：还没有 CLI 收得到角色。接上以后删掉这一句。

<a id="model-experience"></a>
## 模型体验

无。还没有 agent 收得到角色。

#### KV Cache 影响

提示词内容和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 还没有 CLI 收得到角色，所以改角色、改预设都不影响对话。仓库自带的东西眼下还是各 CLI 自己读，在这里去掉了也一样。
- 连不上的 MCP 服务器看不出来：agent 用它之前，没有谁去连它。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
