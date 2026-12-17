---
description: "OpenAtelier 画布卡片里的对话组件。"
kind: "package-reference"
---

# @openatelier/component-chat

[English](README.md) | 中文

## 概述

这个浏览器插件登记对话卡。启用 `hostNavigation` 后，它接手工作区的会话导航。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包负责浏览器服务 `ctx.chatComponent`，提供对话目标登记、正文提供者和画布会话集合。公开类型由 `./client/contract` 声明。

要加一种对话目标的包，把它合并进 `ConversationTargetMap`，再经 `ctx.chatComponent.registerTargetType` 登记。正文提供者经 `registerContentProvider` 登记，正文画在 `oa.chat.content` 里、键是它的 id。

从栏上的「会话」按钮打开最近的会话；面板贴着按钮所在的那条栏、靠按钮那一侧的窗口边弹出，有会话在跑时按钮外圈转一道弧。列表在本地按会话标题和工作区名称过滤，启用正文搜索时再追加其他命中。勾选「显示已归档」后，可以查看已归档会话并取消归档。选择画布上已有的会话会定位到原卡片，已关闭的卡片也会重新打开。本插件还给搜索面板登记「对话」页签：当前画布上开着卡的会话，在跑、回了话的在前，每个写出这张画布上开了几张卡；↩ 先问「去哪一张？」在它开着的几张卡里选，或在焦点卡右边新建卡片打开。

<a id="understand-the-implementation"></a>
## 理解实现

宫格页签里的「对话」在用户所在对话的工作区里（没有就用默认工作区）新建一个空白会话，页签变成这个对话。打开的对话会在切换页签时保留本地会话状态。关对话的页签不会停掉会话，所以对话不报「还没收尾」，agent 这一轮还没结束也直接关、不问。新建会话时会跳过画布上已有的空白会话，包括已关闭的卡。所有提供者都答复且只有一个认领目标时才显示正文；能马上知道的提供者经 `claimNow` 答复，这时正文跟页签同一次渲染出来。Host 还在建新会话时，页签里马上就有输入框；在里面打的字，会话一建好就交给认领它的提供者的 `adoptDraft`，卡自己的输入框里就有这些字。默认等待三秒，可通过 `contentResolveTimeoutMs` 调整。对话页签的右键菜单最前面是这个会话自己的操作，取自 DSH 的会话菜单（置顶、重命名、标为未读、分叉、拷贝 Session ID、归档），带它们的键；带子菜单的操作只留在 DSH 自己的菜单里。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 缺少目标插件时会保留保存的目标。重新安装对应插件后可继续使用。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
