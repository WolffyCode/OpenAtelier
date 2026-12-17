---
description: "OpenAtelier 画布的窗口外框。"
kind: "package-reference"
---

# @openatelier/shell

[English](README.md) | 中文

## 概述

这个私有浏览器插件占用 `root`，声明舞台和浮岛插槽。`./client/contract` 放插槽名和浮岛条目的顺序。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

画布登记到 `oa.shell.stage`；浮岛条目登记到 `oa.shell.island.item`，`order` 取 `ISLAND_ORDER`。

注入 `toasts` 显示底部正中唯一的一条提示：`show({ kind: 'undo', text, ms, onUndo })` 是带倒计时圈的撤销条，`show({ kind: 'hint', icon, text, detail, ms })` 是一行提示。新的一条顶替正在显示的；指针停在条上时倒计时暂停；返回的句柄只撤掉它自己那条。不给 `ms` 的一条一直在、没有倒计时圈，直到 `dismiss()`，用于用户在挑东西时一直要看见的提示；`nudge()` 让它晃一下引起注意，减少动态效果时改成边框闪一下。

注入 `confirm` 在不可撤销的操作前确认：`ask({ title, confirmLabel, danger, anchor, align, ... })` 点确认按钮得 `true`，点取消、按 Esc、点外面或来了新的问题得 `false`。确认框从 `anchor` 下方长出（放不下就在上方），按 `start` 或 `end` 边对齐，键盘焦点先落在取消上。

<a id="understand-the-implementation"></a>
## 理解实现

外框投放主题并显示焦点会话的标题。它提供布局服务、浮层和底部插槽，不登记原来的侧栏。提示条和确认框由外框持有的两个模型画出，所有插件显示得都一样。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 画布和浮岛中的条目由各自的插件提供。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
