---
description: "OpenAtelier 设置里的“agent 角色”各页。"
kind: "package-reference"
---

# @openatelier/settings-roles

[English](README.md) | 中文

## 概述

这个私有浏览器插件填设置里“agent 角色”的各页：全部角色排成卡片，每个角色有一页可以编辑。一个角色是一整套有名字的系统提示词、skills、MCP 服务器和插件。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

不用配置。角色由 [`@openatelier/agent-directory`](../agent-directory/README.zh.md) 保存，能带的东西来自 [`@openatelier/agent-market`](../agent-market/README.zh.md) 的 `ctx.agentMarket`。页面有 `agent-roles`、`agent-roles.<角色>` 和 `agent-roles.new`。

<a id="understand-the-implementation"></a>
## 理解实现

各页共用一个 `RolesModel`。正在填的角色在保存之前只在这个模型里，离开它的页会先问一句。打开页面时角色就带着的排在清单前面，之后不挪位置，所以开开关关时什么都不会动。会运行命令的，打开开关后在名字下面那一行写明，保存以后不再写。

`limitsOf` 写出哪些 agent 用不上一样东西，或用不上里面的哪部分。整类都还没接的 agent 不写。

`NotConnected` 和角色页的底部画的是同一句文案 `notConnected`：还没有 CLI 收得到角色。接上以后删掉这一句。

<a id="model-experience"></a>
## 模型体验

无。还没有 agent 收得到角色。

#### KV Cache 影响

提示词内容和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 还没有 CLI 收得到角色，所以改角色不影响对话。
- 连不上的 MCP 服务器看不出来：agent 用它之前，没有谁去连它。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
