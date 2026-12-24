---
description: "OpenAtelier 设置里的“快捷键”页：列出所有快捷键，也在这里改。"
kind: "package-reference"
---

# @openatelier/settings-shortcuts

[English](README.md) | 中文

## 概述

这个私有浏览器插件给设置的“快捷键”页填内容。它分组列出快捷键服务里的每条命令，按名字或按键查找，并为命令录新的键。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

Mod+/（`shortcuts.open`）打开设置并到这一页。命令登记到 `ctx.shortcuts` 后就会出现在这里，它的 `place` 写明归哪一组（`canvas`、`card`、`chat`、`files`）和组内顺序；没写的列在“其他”。固定的键和鼠标手势由 `registerFixed` 登记，不能改；手势写 `motion`，不写 bindings。

点一行右边的键开始录：按下的组合立刻保存，Backspace 让这条命令没有键，按 Escape 或点别处就不录了。一条命令只有一个组合。别的命令正在用这个组合时先问：拿过来，对方就没有键，两处改动一次写入。

不带 Command、Control 或 Option 的组合，系统和文本框要用的组合（`reserved-keys.ts`），固定操作的组合，以及网页版里浏览器自己要用的组合，都不能用。

<a id="understand-the-implementation"></a>
## 理解实现

`ShortcutsModel` 管着这一页要画的全部内容和按键的全部规则；`ShortcutsPage` 照着画，并把每次按键先交给它。等按键时用 `ctx.shortcuts.recording(true)` 让桌面版的菜单键先让开。改过的键由快捷键服务存在这台电脑上。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 读不出的配置要在软件外面修。桌面版能从这一页打开文件；网页版存在 `localStorage` 的 `dsh.keybindings.v1`，这一页打不开。
- 插件的命令只能归进上面几组或“其他”，不能自己加一组。
- 设置左上的搜索只找到这一页，找不到单条快捷键。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
