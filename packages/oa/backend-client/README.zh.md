---
description: "给界面插件用的 OpenAtelier 后端服务。"
kind: "package-reference"
---

# @openatelier/backend-client

[English](README.md) | 中文

## 概述

这个私有浏览器插件把后端服务交给界面和装在上面的插件，按电脑区分。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

类型从 [`backend-contract`](../backend-contract/README.zh.md) 引入。界面插件注入 `oaBackend`，不直接用 Paseo 的包。`ctx.oaBackend.host(id)` 上有接口表里的全部调用；`withoutHooks(ids)` 给出同样的调用，但不带那几个插件补的内容。

订阅用 `for await` 读，用 `dispose()` 结束。因为别的原因结束时会报错，由读的一方重新打开。

### 测试用的假后端

`@openatelier/backend-client/testing` 扮演后端。被测代码要 `ctx.oaBackend` 的地方，给它 `fake.backend`。

| 假后端上的方法 | 做什么 |
|---|---|
| `answer(name, answer)` | 定下一个调用怎么答。可以抛错，也可以返回一个由测试稍后了结的 promise。没定的调用会报错并写出自己的名字。 |
| `requests(name)` | 这个调用收到过哪些参数，旧的在前。 |
| `answerWatch(name, snapshot)` | 定下订阅一打开、以及每次重连后给出的状态。 |
| `watches(name)` | 打开过的订阅，每个都有 `snapshot`、`update`、`fail`。 |
| `losePaseo()`、`restorePaseo()` | 等着的调用报 `outcome: 'unknown'`，新的调用不带它。订阅留着，恢复后再给一次状态。 |
| `loseBackend()` | 等着的调用报 `outcome: 'unknown'`，订阅全部失败。 |
| `goOffline(status)` | 调用和订阅都报 `oa/kernel-offline`。 |

`agentSnapshot`、`timelinePage`、`timelineRow` 按给的几项拼出合规的 Paseo 数据，`createBackendError` 造一个带字段的错误。

<a id="understand-the-implementation"></a>
## 理解实现

方法由接口表推出来，表里加一行，这里不用写代码。跟后端断开时，调用照官方客户端的样子报错：`DAEMON_CONNECTION_LOST`，带 `outcome: 'unknown'`。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 后端只有本机这一个，用别的电脑的编号会报 `oa/host-unknown`。

<a id="dev-note"></a>
### 开发备注

这个包是私有的，不发布。
