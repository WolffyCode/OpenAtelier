---
description: "后台有没有任务在跑，以及这期间不让它那台电脑休眠。"
kind: "package-reference"
---

# @openatelier/power

[English](README.md) | 中文

## 概述

这个私有后台插件能答出有没有 agent、后台任务或命令行对话在跑；用户开了以后，在跑的时候不让电脑因为没人动而休眠。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

部署把插件挂成 `oa-power`，配置在设置的“通用”页里改。

| 字段 | 含义 |
|---|---|
| `keepAwake` | 有任务在跑时要不要让电脑醒着。默认关，改了立刻生效。 |
| `checkIntervalMs` | 隔多少毫秒看一次有没有任务在跑，默认 30000。 |

客户端挂 `@openatelier/power/remote`，`describe()` 说明这台电脑能不能做到。桌面宿主在更新前、退出前和打开图标菜单时用这里导出的函数：`inspectTasks` 查所有任务，`countRunningChats` 数有几个对话在跑。

<a id="understand-the-implementation"></a>
## 理解实现

`KeepAwake` 在开关打开时立刻看一次，之后按间隔看。有任务在跑时留着一个 `/usr/bin/caffeinate -i -w <pid>`。`-i` 只挡没人动时的休眠：屏幕照样会关，合上盖子或者手动睡眠还是会睡。`-w` 让这个进程在后台没了时自己结束，不管后台是怎么没的。

在跑的 agent（包括等用户回答的）、排队的消息、没结束的后台任务，以及登记在 `workspaceRegistry.activities` 里的一切都算在跑，私有的 Paseo 守护进程也在其中。问不出来时当作在跑。询问不会启动守护进程。

<a id="model-experience"></a>
## 模型体验

无，本包不增加模型输入。

#### KV Cache 影响

提示词内容和缓存键不变。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 只支持 macOS。别的系统上 `describe()` 会说明，设置不起作用。
- 一直没人回答的对话会让电脑一直醒着，直到回答或者停掉它。
- 两次查看之间才开始的任务，从下一次查看起才挡住休眠。

<a id="dev-note"></a>
### 开发备注

测试用替身代替挡住休眠的进程。
