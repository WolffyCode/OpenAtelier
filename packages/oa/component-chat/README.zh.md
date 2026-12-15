---
description: "OpenAtelier 画布卡片里的对话组件。"
kind: "package-reference"
---

# @openatelier/component-chat

[English](README.md) | 中文

## 概述

这个私有浏览器插件以后登记 `openatelier.chat` 组件种类。`./client/contract` 声明它的状态、对话目标登记口和正文提供者登记口。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

要加一种对话目标的包，把它合并进 `ConversationTargetMap`，再经 `ctx.chatComponent.registerTargetType` 登记。正文提供者经 `registerContentProvider` 登记，正文画在 `oa.chat.content` 里、键是它的 id。

<a id="understand-the-implementation"></a>
## 理解实现

插件现在是空骨架。测试里有一个照契约写的样例插件，和契约必须挡住的写法。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 插件现在什么都不登记，行为随画布的工作加进来。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
