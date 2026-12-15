---
description: "OpenAtelier 的无限画布、卡片和组件契约。"
kind: "package-reference"
---

# @openatelier/canvas

[English](README.md) | 中文

## 概述

这个私有插件以后画画布和卡片。`./client/contract` 是组件插件照着写的组件契约，`./types` 放和 Host 存储共用的记录 id。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包负责浏览器服务 `ctx.canvas`，提供卡片放置、组件登记和焦点请求。公开类型由 `./client/contract` 声明。

组件插件把自己的种类合并进 `CanvasComponentStateMap`，经 `ctx.canvas.registerType` 登记 `CanvasComponentType`，正文画在 `canvas.component.body` 里、键是它的实现名。契约用 `import type` 引，服务注入 `canvas`。

<a id="understand-the-implementation"></a>
## 理解实现

插件现在是空骨架。`tests/isolated/` 里有四个单独编译的程序：契约单独编、一个包两个种类、从外面加一种对话目标、两个互不认识的组件放在一起。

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
