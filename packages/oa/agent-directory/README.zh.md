---
description: "OpenAtelier agent 目录。"
kind: "package-reference"
---

# @openatelier/agent-directory

[English](README.md) | 中文

## 概述

Host 列出可用的 agent，分配会话引用，把会话操作交给拥有该会话的提供方。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

部署时通过 `ctx.oaHostSource` 提供本地主机身份，同时注入工作区注册表和 Typert。用 `OA_DATA_ROOT` 指定桌面应用的私有数据根目录。

Host 通过 `ctx.oaAgentDirectory` 汇集服务。提供方在 `ctx.oaProviderRegistry` 登记，调用 `ctx.effect(() => ctx.oaProviderRegistry.register(provider))`。内嵌视图通过 `ctx.oaEmbeddedClaim` 确认正文归属。

客户端挂载 `@openatelier/agent-directory/remote`，通过 `ctx.oaAgentCatalog` 查找 agent，通过 `ctx.oaSessionIndex` 读取会话摘要和操作会话，通过 `ctx.oaConversation` 新建会话和使用公共正文。

<a id="understand-the-implementation"></a>
## 理解实现

目录在创建或发送前先将操作预留记录写入磁盘。重试时必须使用同一个操作号和相同输入。索引在 `oa/contract` 下保存会话摘要、绑定、输入摘要和回执。发送回执丢失时，投递状态保持未知，直到在对话中核对到同一消息。关闭订阅不会重发提示词。

同一会话的发送按顺序执行，上一条回执落盘后才发下一条。不同会话可以并发，同一操作的并发重试共享结果。已发未回时收到 `busy` 可能是时间线尚未更新，目录按 `unknown-result` 处理，返回状态为 `unknown` 的回执，不自动重发。时间线出现同一消息标识的用户消息后可以确认投递。

<a id="model-experience"></a>
## 模型体验

无，目录分派用户请求，不组装模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 内嵌正文由对应的提供方持有。对这些会话调用公共正文操作时返回 `oa/unsupported`。

<a id="dev-note"></a>
### 开发备注

用 `ctx.oaEmbeddedClaim.resolve` 确认正文归属。Host 按完整会话引用查询，不按标题或标识前缀推断归属。

运行网关客户端测试前，用 `pnpm run typecheck` 生成 Host 描述符。
