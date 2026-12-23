---
description: "在 OpenAtelier 画布页签中按项目浏览对话树。"
kind: "package-reference"
---

# @openatelier/component-chat-tree

[English](README.md) | 中文

## 概述

每个画布页签单独保存项目列表和展开状态。没有项目归属的对话列在「对话」分区。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在新卡片或新页签中选「agent对话树」。用「项目」旁的「＋」添加目录。点对话可以定位到它所在的卡片，按住 Shift 点可以另开一张。

不放项目的对话列在「对话」下，每棵树都有；放进项目的只在加了那个项目的树里、列在项目下。对话按你最后给它发消息的时间排，不管是哪个 agent 的；改名、归档、回答写完都不会挪动它。

只有指着的、刚点的或用键盘走到的那一行有底色。已经在画布上打开的对话和别的一样。

在同组内拖动对话就会切到手动排序。拖到画布空白处会新开一张卡，拖到另一段对话的输入框会在草稿中插入引用。点引用可在旁边打开原对话。

树内菜单只显示名称、子菜单箭头和勾选标记。「拷贝」只列字段名，选中后拷贝对应的值。按 ↑↓ 移动，按 → 进入子菜单，按 ← 返回，按回车确认，按 Esc 关闭一层。焦点在对话行时，按回车打开对话，按 Shift+回车在新卡片中打开。

在对话菜单中点「选择」，再点其他行可增选或取消选中，按住 Shift 点可连选。点「归档」会归档选中的对话。其中有正在运行的对话时，树会先询问是否停止。按 Esc 退出选择模式。

<a id="understand-the-implementation"></a>
## 理解实现

`openatelier.chat-tree` 为每个页签绑定一个 `@openatelier/chat-tree-model` 实例。模型负责分组、聚合状态和判断可执行的操作。`src/client/adapter/` 对接会话、工作区和画布服务。`src/client/view/` 绘制视口内的行，把用户操作交给模型。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 适配层目前只提供普通对话。接入群聊和超级智能体时补上暂不支持的类型提示。
- 当前来源统一标为 DeepSeek，尚无目录失效信息。待服务提供真实数据后接入各 CLI 名称和目录状态。
- 当前只列根对话。开放嵌套前需确定父对话不在列表时如何展示子分支。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
