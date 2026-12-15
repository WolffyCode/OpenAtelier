---
description: "OpenAtelier 内置会话提供方。"
kind: "package-reference"
---

# @openatelier/agent-directory-builtin

[English](README.md) | 中文

## 概述

面向内置 DeepSeek 会话的 Host 包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

使用 `@openatelier/agent-contracts/host` 的 `AgentProvider` 接口向目录登记。

<a id="understand-the-implementation"></a>
## 理解实现

Host 工程引用会话控制器、工作区控制器、模型、权限预设和会话状态。

<a id="model-experience"></a>
## 模型体验

无，包清单不发起模型请求。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 本包尚未登记提供方。

<a id="dev-note"></a>
### 开发备注

会话标识转换在 0312 收口，嵌入正文插件届时删除自己的转换函数，改用本包的导出。

目录生成器要求每个工作区包都有 `.` 入口，X3 线交付真实入口时会替换当前的纯类型导出。
