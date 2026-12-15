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
| [`agent-contracts`](agent-contracts/README.zh.md) | 声明公共 agent 服务和 Host 登记类型。 |
| [`agent-directory`](agent-directory/README.zh.md) | 按已登记的提供方分派会话操作。 |
| [`agent-directory-builtin`](agent-directory-builtin/README.zh.md) | 将内置会话接入目录。 |
| [`agent-directory-paseo`](agent-directory-paseo/README.zh.md) | 将 Paseo agent 接入目录。 |
| [`identity`](identity/README.zh.md) | 解析渠道名称、数据根目录和 Host 环境变量。 |
| [`paseo-runtime`](paseo-runtime/README.zh.md) | 管理私有 Paseo 进程资源。 |
| [`ui-brand`](ui-brand/README.zh.md) | 提供侧栏和空白对话页的图案与产品文案。 |

<a id="dev-note"></a>
## 开发备注

这些包都保持私有。`identity` 和 `ui-brand` 随桌面应用分发；`agent-contracts` 只有类型，不分发任何内容。
