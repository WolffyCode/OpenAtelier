---
description: "隔离本机 Paseo 守护进程。"
kind: "package-reference"
---

# @openatelier/paseo-runtime

[English](README.md) | 中文

## 概述

桌面 Host 为守护进程准备私有目录和受限环境。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

使用桌面身份提供的渠道和规范化数据根。服务端入口须位于当前安装目录内。

<a id="understand-the-implementation"></a>
## 理解实现

运行时检查目录归属、标记权限和服务端入口文件。子进程继承命令搜索路径、语言环境、临时目录、用户目录和代理设置。宿主凭据和预加载选项留在 Host。

<a id="model-experience"></a>
## 模型体验

这些 Host 检查不会请求模型。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

检查不会改变提示词或缓存键。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 模块准备启动参数，当前不会启动守护进程。

<a id="dev-note"></a>
### 开发备注

在 macOS 上运行 `node --test packages/oa/paseo-runtime/tests/*.test.mjs`。
