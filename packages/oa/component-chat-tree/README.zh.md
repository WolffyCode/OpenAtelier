---
description: "在 OpenAtelier 画布页签中浏览工作区与会话。"
kind: "package-reference"
---

# @openatelier/component-chat-tree

[English](README.md) | 中文

## 概述

这个浏览器插件在画布页签里列出工作区和会话。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在新卡片或新页签中选「agent对话树」。展开工作区，点会话即可在画布打开。

<a id="understand-the-implementation"></a>
## 理解实现

`openatelier.chat-tree` 组件按展开态承载 `sidebar.workspaces`。工作区插件提供列表和菜单，对话组件负责导航和查找已经打开的页签。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 页签使用列表原生滚动，没有侧栏外围导航。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
