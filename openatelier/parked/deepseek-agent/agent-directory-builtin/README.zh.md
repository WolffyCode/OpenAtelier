---
description: "OpenAtelier 内置会话提供方。"
kind: "package-reference"
---

# @openatelier/agent-directory-builtin

[English](README.md) | 中文

## 概述

通过 Host 目录管理内置 DeepSeek 会话。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在 Host 目录及会话、工作区、模型和权限服务之后加载本插件。通过目录创建、改名、归档和还原会话。安装会话状态服务后还可标为已读。

`suppliers` 给各条模型通路排次序，每条可写备注 `note`；写 `enabled: false` 的不再给新对话选。`defaultSupplier` 指定新对话从哪条通路开始，它的第一个模型随之成为部署的默认模型。两项改了都不用重新加载。

<a id="understand-the-implementation"></a>
## 理解实现

提供方列出已启用的模型通路和权限预设。在选定的工作区或目录中新建会话后，读回实际标识和设置。重试时只补未完成的选择。已读确认只推进到已发布快照中的最近一次完成。

对话的模型调用从它的事件日志，以及它派出的子 agent、旁支对话的日志读（`src/calls.ts`）。每次调用的提供方和模型取自它前面最近的请求头。同一步又结算一次时替换前一次，中间开始过重试的除外。

<a id="model-experience"></a>
## 模型体验

无，会话管理与模型选择不发起模型请求。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 正文仍由嵌入的 DSH 客户端持有。通过目录跟随正文、发送、答复或取消均返回 `unsupported`。

<a id="dev-note"></a>
### 开发备注

单元测试运行 `pnpm exec vitest run packages/oa/agent-directory-builtin`。`tests/builtin.e2e.ts` 和 `tests/shutdown.e2e.ts` 用隔离的配置目录和本地模型替身启动构建好的桌面 Host，归在 `pnpm run test:e2e`。先运行 `pnpm run build`，再运行 `pnpm run test:e2e packages/oa/agent-directory-builtin/`。
