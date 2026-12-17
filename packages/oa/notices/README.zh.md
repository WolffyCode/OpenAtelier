---
description: "OpenAtelier 画布的通知：插件、卡和宿主自己告诉用户一件事的唯一口子。"
kind: "package-reference"
---

# @openatelier/notices

[English](README.md) | 中文

## 概述

这个私有包是插件、卡和宿主自己告诉用户一件事的唯一口子（S11 二）：谁有事要说，谁发一条通知，怎么展示只由宿主定。现在只有契约 `./client/contract`，模型和插件随后加上。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

插件用 `ctx.notices.channel(pluginId)` 拿到自己的口子，用 `registerKind({ kind, level, icon, tone, defaultEvent })` 登记种类（`tone` 是种类色块的颜色名，颜色由宿主按名字取，插件定不了颜色），发、改、撤回、标处理完自己的通知；`onAction` 收自己通知上的按钮。一条通知是 `action`、`info` 或 `quiet`，不能高过它种类登记的档。通知中心、从铃铛滚出来的那一行和画布列表读 `ctx.noticeCenter`：按组合并后的通知和每条读没读过、铃铛的数、滚出来的那一行、勿扰、每张画布最要紧的未读档，以及标读过、清掉、按按钮、打开一条通知的命令。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 这里只有契约，还没有谁提供 `ctx.notices` 和 `ctx.noticeCenter`。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
