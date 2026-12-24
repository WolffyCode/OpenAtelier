---
description: "OpenAtelier 设置里的“关于”页：版本、更新和用到的作品。"
kind: "package-reference"
---

# @openatelier/settings-about

[English](README.md) | 中文

## 概述

这个私有浏览器插件给设置的“关于”页和它下面的一页填内容：显示版本，检查、下载新版本并重启安装，列出本产品包含的作品和它们的许可。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

这一页不用配置。桌面版通过 `dshDesktop.updates` 跟着主进程的更新器走；浏览器里写明网页跟着主机更新，主机换了构建后可以刷新。有版本能下载或已经下好时，齿轮和“关于”那一行带一个点。

重启前先写清会停下什么：正在工作的对话，和这个窗口知道的终端，都由 [`@openatelier/settings-host`](../settings-host/README.zh.md) 给出。没有要停的就直接重启。应用在重启前会再查一遍；发现用户没同意停下的工作时什么都不做，由这一页再问一次。

改了 `packages/oa/NOTICE`、许可文件、产品版本或应用图标后，运行 `npx tsx openatelier/scripts/build-about-page.ts`。生成的文件跟源头不一致时用例会失败。

<a id="understand-the-implementation"></a>
## 理解实现

`update-state.ts` 把更新器的状态变成这一页要说的一件事。`UpdateModel` 管着这个状态、用户能做的事和那个问题。打开这一页就会查一次：更新器自动检查失败时不会说出来，它空闲不等于已经是最新。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 这条线还没有发布过安装包；没签名的包不带更新源，所以写明不查更新。
- 下载中断后要从头下。
- 问题里不列新版本会停用的插件：插件还没有声明支持哪些版本。
- 没有对话的后台工作只提一句，不写名字。窗口打开后没显示过的画布，上面的终端不列。
- 浏览器里用提交号称呼构建，因为主机没有给出产品版本。
- 清单只有 NOTICE 写到的作品，不是全部 npm 包。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
