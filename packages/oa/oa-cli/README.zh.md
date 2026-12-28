---
description: "OpenAtelier 的 oa 命令。"
kind: "package-reference"
---

# @openatelier/oa-cli

[English](README.md) | 中文

## 概述

`oa` 命令的程序，agent 和人在终端里用它操作 OpenAtelier。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

在独立的命令行进程里调用一次 `runOa(argv, root)`，传入 `oa` 之后的参数和当前版本的数据目录。用返回值作退出码。官方命令行也可能直接退出进程。不带参数时显示帮助。未登记的命令和显式指定的 `--host`、`--home` 在本地拒绝。

私有的 `oa` 和 `paseo` 启动程序通过 `OA_DATA_ROOT` 把数据目录的绝对路径交给 `lib/types/bin.js`。在终端里没有设置这个变量时，入口从软件包的 `app.asar/package.json` 读取 `oaChannel`，按桌面版的同一套规则确定数据目录。指定路径无效或无法识别渠道时，命令报错退出。入口在调用命令行前清除 `OA_DATA_ROOT` 和 `ELECTRON_RUN_AS_NODE`。

<a id="understand-the-implementation"></a>
## 理解实现

需要后端服务时，`oa` 读取 `run/backend.json`，最多等 15 秒连接本机套接字。它发送一行 [`OaCommand`](../backend-contract/README.zh.md) JSON，带上参数、工作目录和环境变量 `PASEO_AGENT_ID` 中的调用者编号（如果有）。发出后不重试。连上后等后端服务回答，重启最多等 3 分钟，其他命令最多等 30 秒。遇到 `OA_TIMEOUT` 先查执行结果，再决定是否重发。交给官方命令行后不再计时。只有归属表中允许转发的命令才能用后端服务返回的私有目录执行。帮助和钩子在本地运行。

锁定版本的官方命令行随生产依赖一起安装。桌面冒烟检查许可证、命令文件和服务包份数，并使用应用自带的可执行文件测试帮助和离线列表。只在显示帮助时替换名称。如果等待结果时断线，先用 `oa logs <编号>` 查看记录，再决定要不要重发。没拿到新对话编号时用 `oa ls`。JSON 模式下，标准错误流里的工作区说明可能在最后一段错误对象之前。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 后端服务的套接字监听和窗口接入由客户端之外的代码负责。

<a id="dev-note"></a>
### 开发备注

这个包是私有的，不发布。
