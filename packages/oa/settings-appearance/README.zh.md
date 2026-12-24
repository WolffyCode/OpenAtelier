---
description: "OpenAtelier 设置里的“外观”页：界面主题、字体字号、代码怎么显示。"
kind: "package-reference"
---

# @openatelier/settings-appearance

[English](README.md) | 中文

## 概述

这个私有浏览器插件给设置的“外观”页填内容。这一页设的是公共的值，组件自己没单独设就跟着它：界面主题、界面字体、界面字号、正文字号，以及代码的主题、字体、字号、行号和换行。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

用 `ctx.settingsPanel.open(SETTINGS_PAGES.appearance)` 打开这一页；组件能单独设的那几行，`anchor` 就是那一项的名字，例如 `codeFontSize`。在 `ctx.appearance` 登记过、自己设过某一项的组件，会列在那一行下面，点名字到它自己那一页的同一行。组件不用为此另做什么。

<a id="understand-the-implementation"></a>
## 理解实现

这一页读 `useTheme` 的快照，通过 `ctx.theme` 写入。改了立刻生效；没存上就回到已保存的值，并给出“再试一次”。末尾的两块样例就是对话里的代码块和改动块，所以每改一项都看得到。挑字体的行来自 `@openatelier/settings` 的 Factory `oa.settings.font`。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 部署只开了深色的界面主题；另外两种列出来但选不了。
- 界面字号管按钮、列表和菜单的字。对话里的卡片，以及浏览器标签打不开网页时显示的页面，字号不变。
- 命令的输出照旧默认换行，读者可以自己切；换行这一项管代码、文件和改动。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
