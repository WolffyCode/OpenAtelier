---
description: "OpenAtelier 画布的窗口外框。"
kind: "package-reference"
---

# @openatelier/shell

[English](README.md) | 中文

## 概述

这个私有浏览器插件以后占用 `root`，声明舞台和浮岛插槽。`./client/contract` 放插槽名和浮岛条目的顺序。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

画布登记到 `oa.shell.stage`；浮岛条目登记到 `oa.shell.island.item`，`order` 取 `ISLAND_ORDER`。

<a id="understand-the-implementation"></a>
## 理解实现

插件现在是空骨架，只有契约模块有内容。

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
