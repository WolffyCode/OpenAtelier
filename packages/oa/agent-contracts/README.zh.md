---
description: "OpenAtelier agent 协议类型。"
kind: "package-reference"
---

# @openatelier/agent-contracts

[English](README.md) | 中文

## 概述

本包声明 agent 目录、会话索引、对话和提供方的类型。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

用 `import type` 从 `@openatelier/agent-contracts/public` 引入三个服务。浏览器通过主机和 OA 会话标识定位会话。Host 插件从 `@openatelier/agent-contracts/host` 引入提供方登记和原生引用类型。agent 插件、MCP 服务器和全局说明的类型在 `@openatelier/agent-contracts/extensions`，agent 角色的在 `@openatelier/agent-contracts/roles`。从 `@openatelier/agent-contracts/ids` 引入 `OaSessionId`，其品牌与 DSH 会话标识不同。

<a id="understand-the-implementation"></a>
## 理解实现

公共入口只投影选定的 ACP 字段。ACP v1 没有对应形状的内容，如排队的消息、重发的模型请求，类型上注明是 OpenAtelier 自己的。

界面只凭三样东西决定显示什么：agent 的 `capabilities`、会话的 `actions`，以及 agent 报出的列表和选项，不判断 agent 的标识。提供方只在对应方法真能用时才报能力。

`SessionState` 存放会话此刻的状态，与正文各行分开。`state` 帧替换它带的字段。`SessionState.turn` 换成别的轮次或变成空以后，原轮次的行不再变化。

批准请求总是带上已知的调用内容。每个请求用户都可以批准或拒绝，只有一种例外：带 `refusalOnly` 的只提供拒绝，主要是因为显示的命令和实际要运行的不一样。`unshown` 逐条列出显示不了的内容，如调用的参数；`outsideSandbox`、`runsInBackground`、`replacesAll` 说明这次调用比平常多做了什么。界面在用户决定之前把它们都显示出来，这类请求只提供单次批准。`directoryUnknown` 说明没人知道命令会在哪里执行，用户可以接受这一点。Host 入口从工作区服务转出活动类型。

模型或提供方出错导致本轮对话终止时，正文中的错误条目使用 `turn-failed`。单次操作失败沿用该操作的错误码。

创建后还要选择模型或权限模式的提供方实现可选的 Host 方法 `AgentProvider.configure`。目录先保存实际绑定。每次调用先读当前选择，只补齐未完成的设置，再返回读回确认的会话。失败后保留绑定，同一操作号可继续设置。创建时一次带齐选择的提供方可以省略此方法。

所属 agent 会记录模型调用的 provider 实现 `AgentProvider.calls`。每次调用带一个编号，不管读多少遍都一样；一批一批地给，每批带一个标记，下次从那里接着读。有缺口就表示少了一些，这时标记停在第一条读不懂的记录之前。

<a id="model-experience"></a>
## 模型体验

无。本包只声明类型。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- HostId 和 HostEntry 暂由本包声明，待 hosts 提供这两个类型后移交。

<a id="dev-note"></a>
### 开发备注

服务签名或 ACP 基线变动时要复核公共声明快照。
