---
description: "OpenAtelier 桌面端的应用身份与品牌私有包。"
kind: "package-group"
---

# OpenAtelier

[English](README.md) | 中文

## 概述

OpenAtelier 桌面端使用私有包管理应用身份和界面品牌。[网页客户端](../../docs/subsystems/web-client.zh.md)从桌面组合加载品牌插件。

## 目录

- [包](#packages)
- [开发备注](#dev-note)

<a id="packages"></a>
## 包

| 包 | 职责 |
|---|---|
| [`identity`](identity/README.zh.md) | 解析渠道名称、数据根目录和 Host 环境变量。 |
| [`ui-brand`](ui-brand/README.zh.md) | 提供侧栏和空白对话页的图案与产品文案。 |

<a id="dev-note"></a>
## 开发备注

这两个包都随桌面应用分发，保持私有。
