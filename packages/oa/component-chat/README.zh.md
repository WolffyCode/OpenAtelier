---
description: "OpenAtelier 画布卡片里的对话组件。"
kind: "package-reference"
---

# @openatelier/component-chat

[English](README.md) | 中文

## 概述

这个浏览器插件登记对话卡。启用 `hostNavigation` 后，它接手工作区的会话导航。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包负责浏览器服务 `ctx.chatComponent`，提供对话目标登记、正文提供者和画布会话集合。公开类型由 `./client/contract` 声明。

要加一种对话目标的包，把它合并进 `ConversationTargetMap`，再经 `ctx.chatComponent.registerTargetType` 登记。正文提供者经 `registerContentProvider` 登记，正文画在 `oa.chat.content` 里、键是它的 id。

<a id="understand-the-implementation"></a>
## 理解实现

打开的对话会在切换页签时保留本地会话状态。新建会话时会跳过画布上已有的空白会话，包括已关闭的卡。所有提供者都答复且只有一个认领目标时才显示正文。默认等待三秒，可通过 `contentResolveTimeoutMs` 调整。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 缺少目标插件时会保留保存的目标。重新安装对应插件后可继续使用。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
