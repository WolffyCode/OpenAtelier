---
description: "OpenAtelier 对话组件里嵌入的 DSH 对话正文。"
kind: "package-reference"
---

# @openatelier/chat-content-embedded

[English](README.md) | 中文

## 概述

这个私有浏览器插件以后在对话组件里画 DSH 会话。`./session-ids` 是 DSH 会话 id 和 OA 会话 id 之间唯一的转换处。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

id 只用 `toOaSessionId`、`toDshSessionId` 转换，不把一种品牌断言成另一种。用它们的项目引用 `tsconfig.ids.json`，不引浏览器项目。

<a id="understand-the-implementation"></a>
## 理解实现

`session-ids.ts` 单独编成一个项目，这样对话组件引它不会成环。浏览器半边是空骨架，另有一个正文契约的类型消费者。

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
