---
description: "OpenAtelier 后端服务。"
kind: "package-reference"
---

# @openatelier/backend

[English](README.md) | 中文

## 概述

这个私有 Host 插件负责运行 paseo 服务，把跟对话有关的一切原样转交，自己不留副本。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

别的包通过它提供的服务使用后端，不直接引用代码：这个包只导出插件入口。类型在 [`backend-contract`](../backend-contract/README.zh.md)。

<a id="understand-the-implementation"></a>
## 理解实现

每个目录在自己的 `contract.ts` 里写明别人能用什么。目录之间只引对方 `contract.ts` 里的类型，由 `src/index.ts` 一处把实现拼起来。

这里不存对话，不判断一次调用该不该做，也不替谁等。一次调用就是 `backend-contract` 里接口表的一行；只有写着 `adapt` 并说明原因的行，才有自己的函数。

### `kernel/`

启动、接上、重启、停止 paseo 服务，持有唯一一条连接。`connect` 在服务启动时会等，在重连时照样把客户端交出去，在离线时直接拒绝。`KernelConnection.ended` 表示这个客户端不会再回来；其他断线由官方客户端自己恢复。插件卸下只断开连接，agent 照常干活。

`capabilities.ts` 列出连接时要在官方默认之外多报的能力。不报的话，Paseo 会把一些对话从列表里去掉。

### `passthrough/`

按接口表转交调用和订阅，放 `adapt` 那几行的函数。

### `providers/`

把 Claude 和 Codex 的整条提供方设置写进本机的 Paseo 配置。保存时保留打码项的原值，再重读配置。提供方环境变量只显示名单中的模型名、配置目录和不含账号、密码、查询参数或片段的中转地址。删除提供方时也会把它从自动起名清单中移除。

### `hooks/`

在新建对话前、发送消息前，运行插件要补的内容。

### `oa/`

保管能力清单，接收 `oa` 的命令。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 插件入口还不提供任何东西，也没有部署清单装它。

<a id="dev-note"></a>
### 开发备注

Paseo 的客户端、套接字和目录都不离开这个包。
