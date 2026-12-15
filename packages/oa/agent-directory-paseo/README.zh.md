---
description: "检查外部 Claude Code 的安装状态。"
kind: "package-reference"
---

# @openatelier/agent-directory-paseo

[English](README.md) | 中文

## 概述

Host 通过守护进程的安装检查接口区分命令缺失和检查失败。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

在请求登录状态或模型前，用本代客户端检查安装状态。

<a id="understand-the-implementation"></a>
## 理解实现

守护进程解析可执行文件。适配器返回安装状态和可选版本号，过滤诊断原文和命令路径。

<a id="model-experience"></a>
## 模型体验

这些 Host 检查不会请求模型。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

检查不会改变提示词或缓存键。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 安装成功无法证明已登录或模型可用。

<a id="dev-note"></a>
### 开发备注

在 macOS 上运行 `node --test packages/oa/agent-directory-paseo/tests/*.test.mjs`。
