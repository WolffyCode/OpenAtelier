---
description: "本机 CLI 子会话。"
kind: "package-reference"
---

# @openatelier/agent-delegation

[English](README.md) | 中文

## 概述

桌面 Host 为本机 CLI 会话提供只监听回环地址的 MCP 服务。每个会话能创建独立子会话并管理自己的后代。父子关系由目录保存。

## 使用本包

在目录和 CLI 提供方之间登记插件。Host 向提供方注入 `oaAgentDelegation`，在内存里交付地址和授权头。密钥和端口保存在私有数据目录。`maxDepth`、`maxRunning` 和 `maxOpen` 默认分别为 2、5 和 20。把任意上限设为零即可禁止新建子会话。

## 模型体验

CLI 通过 openatelier 工具选连接、分派任务、追加消息、查看、停止或归档后代。任务通过选中的连接发往独立的子会话。工具不能选择更宽松的权限档。

派发前，Host 在 `oa/delegations.json` 里记录父子会话、操作号和消息号。关闭界面后，Host 仍会跟踪子会话。遇到等待用户处理的请求或任务回合结束时，Host 经父会话的连接向发起会话发出通知。主动停止不会触发通知。送达或脱离后移除等待记录，重启后继续跟踪尚未结束的任务。

## 已知限制和待办

仅限本机 Claude Code 和 Codex 会话。原端口被占用时，已启动的进程需重新启动才能拿到新地址。
