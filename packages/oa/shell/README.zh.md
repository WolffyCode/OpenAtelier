---
description: "OpenAtelier 画布的窗口外框。"
kind: "package-reference"
---

# @openatelier/shell

[English](README.md) | 中文

## 概述

这个私有浏览器插件占用 `root`，声明舞台，沿窗口四边画四条栏。`./client/contract` 放插槽名、内置栏按钮的 id 和栏所在的边；`./client/command-keys` 造 OpenAtelier 所有命令的默认键（⌘ + 键，网页上再加 ⌥；⇧⌘ + 键，到处一样）。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

画布登记到 `oa.shell.stage`，画布按钮登记到 `oa.shell.bar.canvas`，固定在顶上一行的最前面。栏按钮按 id 登记到 `oa.shell.bar.button`：内置按钮用 `BAR_BUTTON_IDS`，由外框的默认摆法放置，全在顶上一行；用别的 id 登记的按钮先不上栏，等用户自己放上去。登记时给 `label`：「栏里放什么…」里按这个名字列出它。每个按钮拿到所在栏的 `edge`，`towardCanvas(edge)` 给出它的提示和它打开的东西朝哪一侧。栏上带 `data-oa-bar`，值是它所在的边，面板可以贴着按钮所在的那条栏摆放。

注入 `toasts` 显示底部正中唯一的一条提示：`show({ kind: 'undo', text, ms, onUndo })` 是带倒计时圈的撤销条，`show({ kind: 'hint', icon, text, detail, ms })` 是一行提示。新的一条顶替正在显示的；指针停在条上时倒计时暂停；返回的句柄只撤掉它自己那条。不给 `ms` 的一条一直在、没有倒计时圈，直到 `dismiss()`，用于用户在挑东西时一直要看见的提示；`nudge()` 让它晃一下引起注意，减少动态效果时改成边框闪一下。

注入 `confirm` 在不可撤销的操作前确认：`ask({ title, confirmLabel, danger, anchor, align, ... })` 点确认按钮得 `true`，点取消、按 Esc、点外面或来了新的问题得 `false`。确认框从 `anchor` 下方长出（放不下就在上方），按 `start` 或 `end` 边对齐，键盘焦点先落在取消上。

<a id="understand-the-implementation"></a>
## 理解实现

外框投放主题并显示焦点会话的标题。它提供布局服务、浮层和底部插槽，不登记原来的侧栏。顶上一行永远在、高 40；左右栏（宽 44）和底栏（高 36）有按钮才画。栏没有底：外框写出每条边被栏占了多少、卡在栏外多远淡完（`--oa-bar-top`、`--oa-bar-top-fade` 等，没有栏的边都是 0），画布据此让卡从栏下面过时淡出；有底栏时把底部正中的提示条让到它上面。提示条和确认框由外框持有的两个模型画出，所有插件显示得都一样。

按钮由用户自己摆：按住拖过 4 像素就提起来，有按钮的栏显示会插到哪里，空着的边显示虚线框，松手放下，按 Esc 放回原处。在按钮上右键可以移到别的栏或从栏里拿掉；在按钮上或栏的空白处右键还能打开「栏里放什么…」，一次定好每个按钮放哪，或者恢复默认摆法。画布按钮位置固定，菜单是它自己的。摆法存在这台设备的本地存储里，每张画布、每个窗口都一样；存的不是摆法时用默认摆法。

⇧⌘\\（也是两个菜单的最后一项）藏起所有栏：只留红绿灯和画布按钮，各边让出的地方还给画布。指针在离某条边 6 像素以内、或顶上一行里任何地方停 0.3 秒，那条栏就滑出来压在卡上面，画卡身色的底、朝画布那一侧带投影；指针离开 1 秒后收回去。同一个键或同一项再显示所有栏。藏没藏也存在这台设备上。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 画布按钮和栏按钮由各自的插件提供。
- 按钮菜单的「移到」还不标出按钮现在在哪条栏。
- 栏放不下按钮时还不会收进溢出菜单。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
