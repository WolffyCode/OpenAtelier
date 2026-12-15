---
description: "OpenAtelier agent 目录。"
kind: "package-reference"
---

# @openatelier/agent-directory

[English](README.md) | 中文

## 概述

负责 agent 发现、会话查找和对话路由的 Host 包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

使用 `@openatelier/agent-contracts/public` 的服务类型和 `@openatelier/agent-contracts/host` 的提供方登记接口。

<a id="understand-the-implementation"></a>
## 理解实现

Host 工程引用共用类型与 Typert，不依赖具体提供方。

<a id="model-experience"></a>
## 模型体验

无，包清单不发起模型请求。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 当前清单声明依赖，尚未提供远程服务。

<a id="dev-note"></a>
### 开发备注

提供方 SDK 由实现该提供方的包持有。

目录生成器要求每个工作区包都有 `.` 入口，X2 线交付真实入口时会替换当前的纯类型导出。
