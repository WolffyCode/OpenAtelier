---
description: "画布页签的会话目录。"
kind: "package-reference"
---

# @openatelier/chat-tree-model

[English](README.md) | 中文

## 概述

所有树共享会话和工作区归属。每棵树独立保存项目列表、折叠和显示偏好。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

调用 `createTreeModel(ports)` 创建模型，订阅快照，按可见范围取行并发送命令。宿主经画布组件保存 `TreeState`。

<a id="understand-the-implementation"></a>
## 理解实现

每个会话只有一个展开父节点。引用不重复计算状态。无根环有稳定入口，遍历在第 32 层停止。置顶顺序属于共享目录。

<a id="model-experience"></a>
## 模型体验

无。目录只读会话元数据，不生成模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 本版显示根对话，嵌套展示和批量操作留待后续。

<a id="dev-note"></a>
### 开发备注

关闭视图时退订。组件的持有者负责释放模型。
