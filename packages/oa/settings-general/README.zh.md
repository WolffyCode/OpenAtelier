---
description: "OpenAtelier 设置里的“通用”页。"
kind: "package-reference"
---

# @openatelier/settings-general

[English](README.md) | 中文

## 概述

这个私有浏览器插件给设置的“通用”页填内容：界面语言、任务在跑时不让电脑休眠、开机时自动启动、关掉窗口后继续在后台运行。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

| 行 | 存在哪 |
|---|---|
| 界面语言 | [语言服务](../../client/locale/README.zh.md)的 `locale.preference`；没有这一项就跟随系统 |
| 任务在跑时不让电脑休眠 | [`oa-power`](../power/README.zh.md) 的 `keepAwake`，管的是后台那台电脑 |
| 开机时自动启动 | 系统自己的登录项 |
| 关掉窗口后继续在后台运行 | 桌面版的 `desktop/settings.json` |

后两行要有桌面版，它提供 `window.dshDesktop.background`，类型是 `@openatelier/settings-general/types` 里的 `DesktopBackgroundBridge`。浏览器里写明桌面版才有。

<a id="understand-the-implementation"></a>
## 理解实现

`GeneralModel` 存着这一页画的所有东西，`GeneralPage` 用 [`@openatelier/settings`](../settings/README.zh.md) 的共用件画出来。语言和第一个开关先变再存，后台没收下就变回去，并给出“再试一次”。桌面版的两个开关显示它答复的样子。

后台断开时各行都不能动，上面写明原因。

<a id="model-experience"></a>
## 模型体验

无，本包只改变浏览器里的展示。

#### KV Cache 影响

提示词内容和缓存键不变。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 四行都由这一个包画，别的插件不能往这一页加行。
- 设置的搜索只能找到这一页，找不到具体某一行。
- 桌面版的两行在 Windows 上也写“菜单栏”，那里的图标其实在系统托盘。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
