---
description: "OpenAtelier 设置里的主机切换和“概览”页。"
kind: "package-reference"
---

# @openatelier/settings-host

[English](README.md) | 中文

## 概述

这个私有浏览器插件写明设置正在看哪台主机、换到另一台，并填“概览”页：主机的名字、图标和颜色，它那台电脑的情况，数据文件夹，诊断信息和重启。要连别的电脑时，也由它来问怎么连。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

这个插件不用配置。它跟着 [`@openatelier/hosts`](../hosts/README.zh.md) 的 `ctx.hosts` 和 `ctx.hostStatus` 走，几台主机都行。桌面版在文件管理器里显示数据文件夹，也能重启；网页版拷贝路径，没有重启。

重启前要问一句的页从 `./client/restart` 引：`followInterruptions(ctx)` 跟着正在工作的对话和这个窗口知道的终端，`InterruptedList` 在问题里把它们画出来，`interruptedCopy` 是它的文案，加进那一页自己的词典。

<a id="understand-the-implementation"></a>
## 理解实现

`HostRows` 把主机列表和每台的连接合成一份，切换和页面都照它画。换一台主机，页面从头开始。窗口自己的主机断开时，各行留着、变淡；别的主机断开时，只剩最上面那块和连接给出的原因。

为新主机填的东西只在 `AddHostDialog` 自己的状态里，关闭就没了，由 `add-host-form.ts` 检查。`ctx.hosts.connectable` 里没有的路，框里写明连不了。它不是 HTML 表单，这样浏览器不会提出保存密码。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 还连不了别的电脑。正在连接、核对配对链接、改连接方式、移除主机、两边版本不一样，这些都还没有界面。
- `ctx.hosts.sshNames` 里有名字时，才列出 SSH 配置里的名字。
- 窗口打开后没看过的画布，上面的终端不会列在重启前的问题里；没有对话的后台工作也不会。
- 显示数据文件夹的按钮在各个系统上都写“访达”。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
