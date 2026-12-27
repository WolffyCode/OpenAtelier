---
description: "OpenAtelier 后端服务的类型。"
kind: "package-reference"
---

# @openatelier/backend-contract

[English](README.md) | 中文

## 概述

界面、插件和 `oa` 命令跟后端服务共用的类型，外加接口表和两边都要用的几个函数。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

用 `import type` 从 `@openatelier/backend-contract` 引入。Paseo 自己的类型也从这里拿，名字照旧，因为只有后端和 `oa` 可以依赖 Paseo。

| 用在哪 | 类型 |
|---|---|
| 全部调用 | `Backend`、`HostBackend`、`Watch` |
| 对话里的每一行 | `AgentTimelineItem`、`ToolCallTimelineItem`、`AgentStreamMessage`、`FetchAgentTimelinePayload` |
| 发送和新建 | `SendMessageOptions`、`AgentMessageReceipt`、`CreateAgentRequestOptions`、`SwitchAgentProviderOptions` |
| 批准和提问 | `AgentPermissionRequest`、`AgentPermissionAction`、`AgentPermissionResponse` |
| 排队 | `AgentQueueItem`、`AgentQueueWithdrawResult`、`AgentQueuePromoteResult` |
| 调用失败 | `BackendError`、`BackendErrorCode` |
| 连没连上 | `KernelStatus` |
| 后端插件 | `BeforeCreate`、`BeforeSend` |

要传到后端的类型也在 `@openatelier/backend-contract/types`，那里没有值。

`getParentAddressFromLabels` 从标签里读出 agent 是哪个对话开的，`getOpenAgentTabLabel` 读出它要不要显示出来。两个都是从 Paseo 搬来的（`agent-labels.ts`）。

报错用 `proseWithoutKeys`，设置中的命令和地址用 `withoutKeys`。两者都用 `masked` 替换密钥，不读文件。对话正文和工具输出不做这种替换。

提供方的环境变量值是 `MASKED_ENV`，表示已经设置、不给看。原样交回来就是不改。

<a id="understand-the-implementation"></a>
## 理解实现

`paseo.ts` 只转出类型，Paseo 升级后字段变了，用到它的地方会编译不过。`rows.ts` 是接口表：`pass` 和 `watch` 只写官方客户端的方法名，`adapt` 要写明为什么需要自己的函数。`calls.ts` 从表里推出每个调用，参数和结果跟官方方法一样，只去掉出不了进程的函数和取消信号。Paseo 没有的调用写在 `OwnCalls`。`omitted.ts` 列出官方客户端里没接的每个方法和不接的原因。一个方法两边都没有，测试就不过，所以 Paseo 升级后加了什么看得见。

`BackendError` 在调用方的进程里重新拼出来，能转成 JSON 的字段都在。分辨错误看字段，不用 `instanceof`。带 `outcome: 'unknown'` 的，请求可能已经送到，所以不自动重发。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- `HostId` 在这里和 `@openatelier/hosts/types` 各声明了一份，品牌相同。

<a id="dev-note"></a>
### 开发备注

引用 Paseo 的包一律只引类型。后端和调用方都要用的值才放进来。
