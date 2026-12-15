---
description: "根据私有 Paseo 守护进程描述 Claude Code。"
kind: "package-reference"
---

# @openatelier/agent-directory-paseo

[English](README.md) | 中文

## 概述

Host 根据私有守护进程的快照、安装检查和账号状态，按主机和工作目录描述 Claude Code。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

按主机和可选的工作目录订阅目录项。数据流先给基线，再给增量。显式刷新也通过同一个目录发起。会话视图按安装订阅。建会话时传入目录的预留，首句另外发送。

<a id="understand-the-implementation"></a>
## 理解实现

守护进程解析可执行文件。目录项先订阅全局和该目录的快照更新，再把两份快照都读一遍。同一范围的两份快照，以守护进程后生成的为准。来源启用时才检查安装，命令已安装时才读账号。同一连接上对同一目录显式刷新后，或来源重新启用后，两项都重查。被之后的刷新或来源禁用赶超的结果直接丢弃。账号取自守护进程诊断里的 Auth 行，这一行一直延续到守护进程追加的那几行之前。只有一条 Auth 行、且整段是带布尔 `loggedIn` 的 JSON 才算数，其他输出一律读作未知。账号已登录或未知时才提供建会话和发送，检查中和确认未登录时都不提供。计划模式从可选模式和默认值中剔除。

快照开始或结束加载时，一到就报给运行时的退出保护，不管读者有没有取走。读者离开时还有探测在加载，目录项会继续监听，直到这次探测结束或连接被替换。读诊断会让守护进程刷新全局快照，所以读账号也受保护，直到守护进程答复。显式刷新从发出请求起受保护，直到守护进程答复。来源禁用时显式刷新什么也不探测。连接丢失时报告无法连接，直到其他租约让守护进程恢复，之后不再向这个连接发请求，也不再发布它的结果。目录项不含诊断原文和命令路径。

会话视图先列出所有页的 Claude agent（含已归档），再接守护进程的增量和移除。每个 agent 映射成本安装下的原生引用，agent 元数据 `oa.sessionId` 带着目录预留的会话 ID。建会话先按该目录当前的快照核对所选模型和模式：计划模式拒绝，没有允许的默认模式也拒绝。然后打开目录，不带首句和标题地建 agent，幂等键由预留推出。发送沿用目录给的消息 ID，守护进程按这个 ID 的回执防止重复投递。agent 正忙就拒绝，不打断也不排队；只有它最新一轮里就是这条消息时例外，这样的重试交给守护进程，由回执答复。

<a id="model-experience"></a>
## 模型体验

无。安装检查不会请求模型。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

检查不会改变提示词或缓存键。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 账号状态取自 Paseo 诊断信息末尾 `claude auth status` 输出的 JSON 字段 `loggedIn`，其他输出一律按未知处理。测试只用合成输出，不运行真实账号命令。假守护进程测试只验证映射和顺序。按 Paseo 0.21.4 发布源码阅读，命令缺失时不会进入 SDK 启动路径（f2d79300 的 Claude 提供方 agent.ts 第 2185～2197、2261～2277、4423～4452 行和 model-discovery.ts 第 67 行）。仍需在发布包的 worker 中实测原生 SDK 平台包解析。

<a id="dev-note"></a>
### 开发备注

在 macOS 上运行 `pnpm exec vitest run packages/oa/agent-directory-paseo/tests`。
