---
description: "OpenAtelier 的应用身份、品牌与协议私有包。"
kind: "package-group"
---

# OpenAtelier

[English](README.md) | 中文

## 概述

OpenAtelier 桌面端使用私有包管理应用身份、界面品牌和 agent 协议类型。[网页客户端](../../docs/subsystems/web-client.zh.md)从桌面组合加载品牌插件。

## 目录

- [包](#packages)
- [开发备注](#dev-note)

<a id="packages"></a>
## 包

| 包 | 职责 |
|---|---|
| [`backend`](backend/README.zh.md) | 运行 paseo 服务，把调用转交给它。 |
| [`backend-client`](backend-client/README.zh.md) | 把后端服务交给界面插件。 |
| [`backend-contract`](backend-contract/README.zh.md) | 声明后端服务的类型。 |
| [`oa-cli`](oa-cli/README.zh.md) | `oa` 命令。 |
| [`agent-contracts`](agent-contracts/README.zh.md) | 声明公共 agent 服务和 Host 登记类型。 |
| [`agent-directory`](agent-directory/README.zh.md) | 按已登记的提供方分派会话操作。 |
| [`agent-directory-paseo`](agent-directory-paseo/README.zh.md) | 将 Paseo agent 接入目录。 |
| [`agent-claude`](agent-claude/README.zh.md) | 向 Paseo 适配层描述 Claude Code。 |
| [`agent-codex`](agent-codex/README.zh.md) | 向 Paseo 适配层描述 Codex。 |
| [`change-requests`](change-requests/README.zh.md) | 查对话里的合并请求，合并它们，重跑没过的检查。 |
| [`identity`](identity/README.zh.md) | 解析渠道名称、数据根目录和 Host 环境变量。 |
| [`paseo-runtime`](paseo-runtime/README.zh.md) | 管理私有 Paseo 进程资源。 |
| [`power`](power/README.zh.md) | 答出有没有任务在跑，并在这期间不让电脑休眠。 |
| [`ui-brand`](ui-brand/README.zh.md) | 提供侧栏和空白对话页的图案与产品文案。 |
| [`hosts`](hosts/README.zh.md) | 发布主机列表和主机身份类型。 |
| [`shell`](shell/README.zh.md) | 占用窗口，声明舞台和浮岛插槽。 |
| [`canvas`](canvas/README.zh.md) | 画画布和卡片，持有组件契约。 |
| [`settings`](settings/README.zh.md) | 在画布上方显示设置面板。 |
| [`settings-models`](settings-models/README.zh.md) | 填设置里“模型与 CLI”的各页，保管每个 CLI 的模型提供方。 |
| [`settings-usage`](settings-usage/README.zh.md) | 记下每次模型调用，并填设置里的“用量统计”和“单价”两页。 |
| [`settings-roles`](settings-roles/README.zh.md) | 填设置里“agent 角色”的各页。 |
| [`settings-general`](settings-general/README.zh.md) | 填设置的“通用”页。 |
| [`settings-appearance`](settings-appearance/README.zh.md) | 填设置里的“外观”页：界面主题、字体字号、代码怎么显示。 |
| [`settings-shortcuts`](settings-shortcuts/README.zh.md) | 填设置里的“快捷键”页。 |
| [`settings-host`](settings-host/README.zh.md) | 切换设置里正在看的主机，填它的“概览”页。 |
| [`settings-about`](settings-about/README.zh.md) | 填设置里的“关于”页：版本、更新和用到的开源软件。 |
| [`search`](search/README.zh.md) | 在画布上方打开搜索面板，每个提供方一个页签。 |
| [`notices`](notices/README.zh.md) | 收下所有通知，记着通知中心和铃铛要画的东西。 |
| [`component-browser`](component-browser/README.zh.md) | 登记浏览器组件种类，提供 `ctx.browser` 服务。 |
| [`component-chat`](component-chat/README.zh.md) | 登记对话组件种类。 |
| [`chat-tree-model`](chat-tree-model/README.zh.md) | 维护会话关系和单棵树的状态。 |
| [`component-chat-tree`](component-chat-tree/README.zh.md) | 由 `adapter/` 对接画布页签和 `chat-tree-model`，由 `view/` 绘制对话树。 |
| [`component-editor`](component-editor/README.zh.md) | 登记文件组件种类（宫格里没有），提供 `ctx.editor`。 |
| [`component-files`](component-files/README.zh.md) | 登记目录树组件种类，提供 `ctx.files`。 |
| [`file-picker`](file-picker/README.zh.md) | 用同一个弹窗向用户要文件或文件夹，提供 `ctx.filePicker`。 |
| [`component-terminal`](component-terminal/README.zh.md) | 登记终端组件种类，提供 `ctx.terminal`。 |
| [`chat-composer-model`](chat-composer-model/README.zh.md) | 为嵌入对话提供模型选择、工作区选择和按键提示。 |
| [`chat-agent-sessions`](chat-agent-sessions/README.zh.md) | 用同一套对话界面显示 agent 目录里的对话，提供 `ctx.agentSessions`。 |
| [`chat-content-embedded`](chat-content-embedded/README.zh.md) | 画 DSH 对话正文，转换会话 id。 |
| [`plugin-market`](plugin-market/README.zh.md) | 找、装、更新界面插件，填好设置里它们的两页。 |
| [`agent-market`](agent-market/README.zh.md) | 列出给 agent 用的 skills、MCP 服务器和插件，拉取它们，并画设置里的那一页。 |
| [`chat-cards`](chat-cards/README.zh.md) | 把命令输出和约定的代码围栏画成卡片，提供 `ctx.chatCards`。 |
| [`dsh-open-bridge`](dsh-open-bridge/README.zh.md) | 接住 DSH 右栏的打开请求。 |

<a id="dev-note"></a>
## 开发备注

这些包都保持私有。`identity` 和 `ui-brand` 随桌面应用分发；画布的七个包等有了行为再一起接进桌面打包；`agent-contracts` 只有类型，不分发任何内容。
