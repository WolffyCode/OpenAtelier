---
description: "定时对话与心跳的前端状态。"
kind: "package-reference"
---

# @openatelier/schedules

[English](README.md) | 中文

## 概述

一台电脑的定时清单随连接和对话变化而刷新。已有对话的心跳也来自这份清单。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

把同一台电脑的后端服务和对话清单传给 `createScheduleStore(host, directory, signal)`，再订阅快照。打开清单时调 `refresh()`，窗口回到前台时调 `foreground()`，用 `showing(ids)` 告知哪些定时正在显示。中止信号即可关闭。

<a id="understand-the-implementation"></a>
## 理解实现

`run` 接收定时操作名和参数。暂停、继续和删除立即反映在清单上，失败时还原。立即跑一次要等后台返回。同一条定时不能同时改两次。刷新失败保留上一份清单，不确定是否建成时不自动重发。

<a id="model-experience"></a>
## 模型体验

无。清单将提交的定时字段交给后端，不拼装模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 定时的变化没有专门的推送。对话活动、本机操作、重连、回到前台和可见定时的执行时间会触发刷新。

<a id="dev-note"></a>
### 开发备注

窗口全关时，定时仍由后台执行。
