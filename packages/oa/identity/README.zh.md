---
description: "解析 OpenAtelier 桌面端的渠道、数据目录和 Host 设置。"
kind: "package-reference"
---

# @openatelier/identity

[English](README.md) | 中文

## 概述

桌面打包脚本、壳子和开发启动器共用这个私有 ESM 库。打包渠道默认是 `alpha`。`dev` 身份需要桌面应用目录的绝对路径。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

启动前先调 `desktopIdentity` 和 `desktopPaths`。`initializeDesktopRoot` 先核对 `oa-root.json` 里的渠道和格式，再创建组件目录。`configureDesktopEnvironment` 设置壳子和 Host 的环境变量，保留共享的 agent 目录设置。它将 `DSH_DESKTOP_STARTUP_WELCOME` 设为 `off`，用户无需 API 钥匙就能进入工作区，随后可以在「设置 → 模型」里配置提供商。

`desktopUpdateFeedUrl` 给出签名安装包读更新的地址：GitHub 上某一条发布的文件，标签是 `openatelier-2.0-<渠道>-<平台>`，例如 `openatelier-2.0-alpha-mac-arm64`。这条发布要带上 `stable-mac.yml` 和它写到的安装包，并标成预发布：OpenAtelier 1 读的是 GitHub 认作最新的那条发布。

<a id="understand-the-implementation"></a>
## 理解实现

开发版的应用标识和调试端口从同一个目录哈希算出。打包应用从应用元数据读取渠道。显示名和落盘文件夹名分别保存。所有渠道共用 `index.mjs` 中的 `desktopIdentity().productVersion`。OpenAtelier 升版时只改这个字段。随包的 DSH 各包保留自己的版本，供兼容性检查使用。

<a id="model-experience"></a>
## 模型体验

间接影响。模型适配器读取启动器给出的产品版本和渠道，生成请求的 User-Agent。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 本库核对根目录标记，迁移由各存储的所有者负责。启动器检查调试端口是否可用。

<a id="dev-note"></a>
### 开发备注

修改渠道后，运行 `node --test packages/oa/identity/tests/identity.test.mjs`。
