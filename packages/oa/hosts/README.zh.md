---
description: "OpenAtelier 的主机列表和主机身份。"
kind: "package-reference"
---

# @openatelier/hosts

[English](README.md) | 中文

## 概述

这个私有插件提供当前连接的主机，以及窗口到它的连接状态。`./types` 放 Host 和浏览器两边共用的主机 id 类型，`./client/contract` 声明 `ctx.hosts` 和 `ctx.hostStatus`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包负责浏览器服务 `ctx.hosts`，提供本机标识、可连接的主机列表，和每台主机说的自己那台电脑的情况。公开类型由 `./client/contract` 声明。

Host 代码从 `@openatelier/hosts/types` 引 `HostId`，浏览器代码从 `./client/contract` 引。注入 `hosts` 后读 `ctx.hosts.local` 和 `ctx.hosts.list`。

列表里每台主机有名字、图标和颜色，用 `relabel(hostId, change)` 改，只改这台设备上的叫法。`way` 说明怎么连的：`local` 是桌面版自带的 Host，`page` 是给出这个网页的 Host，另外几种（`direct`、`ssh`、`relay`）是到别的电脑的路。`describe(hostId)` 给出系统、处理器、内存、版本和数据文件夹。`diagnostics(hostId)` 写一段给查问题的人看的文字。两个方法都带主机，以后主机多了调用方不用改；没有连接的主机以 `OA_HOST_UNANSWERED` 拒绝。`connectable` 列出这个窗口能连的路，`sshNames` 是用户 SSH 配置里的名字，目前都是空的。

注入 `hostStatus` 读窗口到主机的连接：`ctx.hostStatus.local` 从窗口一启动就有，`ctx.hostStatus.of(hostId)` 按主机取。每条连接有 `status`（`starting`、`connected`、`reconnecting` 或 `failed`，带开始的时间；等着的还说明下一次自动重试是第几次、什么时候，`attempt` 和 `nextAt`，来自连接的重试源；`failed` 还说明是不是刚打开就没连上；经某条路连的主机还可以带延迟和没连上的原因）、立刻重试的 `reconnect()`，以及只有桌面版才有的 `restart()`（连同后台重启应用）。这个重启只在 `./client/desktop-boot`（`desktopBackendRestart()`）一处读，启动屏也用它。

<a id="understand-the-implementation"></a>
## 理解实现

Host 要求 `OA_DATA_ROOT` 是绝对路径。首次使用时，它在文件锁内把随机 UUID 原子写入 `<OA_DATA_ROOT>/oa/host.json`。文件损坏时先改名为 `host.json.bak-<时间戳>` 再重建。停机后移走该文件，下次启动会生成新身份。名字每次启动现读：Mac 上是电脑名称，别的系统是网络主机名，都去掉 `.local`。用户改的存在浏览器存储的 `openatelier.hosts` 里。

`ctx.localHostIdentity.describe()` 通过 Typert 把身份返回给已连接的浏览器。身份读出后，Host 里的其他插件用 `ctx.oaHostSource` 取它。浏览器收到成功响应后才发布一条本机记录，卸载时撤销。读取失败会阻止激活。

`ctx.localHostComputer` 回答窗口关于这台电脑的问题，只读一次。诊断信息里，一条警告或错误只写插件、错误码和在程序里的位置。不写错误消息，因为里面可能引用对话、密钥、地址和命令的输出；也不写电脑的名字，那往往就是用户的名字。

本机连接跟着连接服务的状态走。连接服务从不放弃，最长约 10 秒重试一次，所以 `failed` 由这里判定：刚打开 60 秒还没连上（`FAILED_AT_START_MS`），或者断开以后 2 分钟没连回来（`FAILED_AFTER_DROP_MS`）。之后照样重试，一连上就回到 `connected`。从 `failed` 重试会重新计时。浏览器报离线也算没连上，照常计时。

<a id="model-experience"></a>
## 模型体验

无。模型请求不包含主机身份。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 目前只列出本机，也只跟踪本机的连接。还连不了别的电脑，也没有人读用户的 SSH 配置。
- 用户对主机的改动只存在一份浏览器资料里，另一个开着的窗口要重新载入才看得到。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
