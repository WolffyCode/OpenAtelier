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

Host 插件注入 `oaBackend`，用 `ctx.oaBackend.host(id)` 调用，方法跟界面里的一样。别的包只引它的插件入口（服务在那里声明），不引其他代码。类型在 [`backend-contract`](../backend-contract/README.zh.md)。

<a id="understand-the-implementation"></a>
## 理解实现

每个目录在自己的 `contract.ts` 里写明别人能用什么。目录之间只引对方 `contract.ts` 里的类型，由 `src/index.ts` 一处把实现拼起来。

这里不存对话，不判断一次调用该不该做，也不替谁等。一次调用就是 `backend-contract` 里接口表的一行；只有写着 `adapt` 并说明原因的行，才有自己的函数。

### `kernel/`

启动、接上、重启、停止 paseo 服务，持有唯一一条连接。`connect` 在服务启动时会等，在重连时照样把客户端交出去，在离线时直接拒绝。`KernelConnection.ended` 表示这个客户端不会再回来；其他断线由官方客户端自己恢复。插件卸下只断开连接，agent 照常干活。

`capabilities.ts` 列出连接时要在官方默认之外多报的能力。不报的话，Paseo 会把一些对话从列表里去掉。

桌面打包通过后端服务的生产依赖收录 `@openatelier/oa-cli`。启动时按包名找到它，检查 `lib/types/bin.js` 是否存在。内核收到 `commands` 时，在启动或接手监护进程前写好指定的启动程序。写入失败就停止启动。没有指令时目录保持原样。两种情况都使用私有的 `paseo` 路径。

### `passthrough/`

按接口表转交调用和订阅，放 `adapt` 那几行的函数。`pass` 的行把参数原样交给官方客户端的方法，所以加一行不用写代码。窗口读得慢时，订阅先替它存着没读的；超过 `backlogLimit` 就报错结束，由窗口重新打开。

只有 `files.read` 会自己拒绝：paseo 服务的文件里有密钥，所以它的目录里只读得到用户自己的内容（`private-files.ts`）。

### `remote.ts`

窗口进来的唯一入口：`call` 答一次，`watch` 给一串，都带上接口表里那一行的名字。失败也当作回答送回去，因为直接抛出去的错误只剩错误码和文字，而 Paseo 的错误带的更多。

### `providers/`

把 Claude 和 Codex 的整条提供方设置写进本机的 Paseo 配置。保存时保留打码项的原值，再重读配置。提供方环境变量只显示名单中的模型名、配置目录和不含账号、密码、查询参数或片段的中转地址。删除提供方时也会把它从自动起名清单中移除。

### `hooks/`

在新建对话前、发送消息前，逐个运行插件要补的内容。每个最多 `hookMs`，合起来最多 `hooksTogetherMs`。有一个失败，对话就不建；消息照发，只是不带那个插件补的内容。

### `oa/`

在私有运行目录里监听本机连接，每个连接接收一条命令。后端服务和命令行用同一张归属表核对参数。允许转发的命令各有一个私有目录和一次连接机会。启动时核对属主和进程后清理遗留的命令目录和临时文件。15 秒内没人连接就回收，接通前监护进程换了就断开两端。

状态查询分别报告监护进程和工作进程，隐藏私有连接地址。后台停着也能成功查询状态。重载和重启使用共用内核。配置读取只拿打码后的值，写入和界面使用相同的字段限制，不支持删除。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 在 `kernel/` 自己启动服务之前，客户端先向 [`paseo-runtime`](../paseo-runtime/README.zh.md) 借（`borrowed-kernel.ts`）。
- `chat.resumeCommand` 会报错，并写出自己的名字。
- 插件失败、消息没带上它补的内容时，只有日志里有记录。

<a id="dev-note"></a>
### 开发备注

Paseo 的客户端、套接字和目录都不离开这个包。
