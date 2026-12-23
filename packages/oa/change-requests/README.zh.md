---
description: "OpenAtelier 对话里的合并请求。"
kind: "package-reference"
---

# @openatelier/change-requests

[English](README.md) | 中文

## 概述

主机查出对话里的合并请求现在怎样，并在用户确认后替用户合并，或重跑没过的检查。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

部署时装上 [`forge`](../../experimental/forge/README.zh.md) 和它的 GitHub、GitLab 提供方，它们用这台电脑上的登录运行 `gh` 和 `glab`。不需要它们的界面。

客户端挂上 `@openatelier/change-requests/remote`，带着合并请求的网页地址调用 `ctx.oaChangeRequests`。

| 方法 | 结果 |
|---|---|
| `follow(url)` | 合并请求现在怎样，之后每次变化 |
| `merge(url, method, headSha)` | 最后一个提交还是 `headSha` 时才合并，由代码网站在合并的同一步里核对 |
| `rerunFailedChecks(url, headSha)` | 重跑这个提交上所有没过的检查 |
| `remarks(url, headSha)` | 审查人对代码行提的、还没解决的意见 |

读不到时，`follow` 和 `remarks` 说明原因：没装 `gh` 或 `glab` 是 `tool-missing`，没登录是 `unauthenticated`，两家都不管这个网站是 `unserved`，其他情况给失败的代码。读取会继续，恢复后就有下一帧。合并或重跑没等到答复时是 `unknown`：可能已经做了，看下一帧。

<a id="understand-the-implementation"></a>
## 理解实现

这些方法都不点名对话，所以除非有策略专门授权，[API 网关](../../api/remote-access/README.zh.md)只放主人进来。标题、人名和意见是别人写的，不可信，读的一方只当文字画。

不管有几处在看，`ctx.forge` 对每个合并请求只轮询一份，检查在跑时更勤。没人管的地址在提供方变化时再查一次，因为 `glab` 登录了哪些网站要在启动后过一会儿才知道。

<a id="model-experience"></a>
## 模型体验

无。这个包只供界面用，不增加模型输入。

#### KV Cache 影响

无直接影响。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 代码网站给的状态里没有：撞了哪几个文件、检查通常要多久、合完删不删分支、改了几个文件。
- 没过的检查一起重跑，`forge` 不能单独重跑一项。

<a id="dev-note"></a>
### 开发备注

用例跑的是假的 `gh`，不会连到任何代码网站。
