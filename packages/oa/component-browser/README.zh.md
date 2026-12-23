---
description: "在 OpenAtelier 画布页签里浏览网页，并提供 ctx.browser 服务。"
kind: "package-reference"
---

# @openatelier/component-browser

[English](README.md) | 中文

## 概述

每个浏览器页签在 DSH 浏览器的工具条下显示一个网页。本包同时提供 `ctx.browser`：浏览器页签都经这个标准 API 打开和操作。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在新卡片或新页签中选「浏览器」得到一个空白浏览器，输入网址后按回车。后退、前进、刷新在页面的历史里移动。盾牌按钮解除或恢复 iframe 沙箱，解除期间有警告。最后一个按钮在系统浏览器里打开当前网址。

网页没加载出来时，页签显示 Chrome 在同样情况下显示的那一页：找不到、拒绝连接、超时、连接被重置、断网、重定向太多、网站报错又没有内容、网页崩溃等等，带它的建议，重新加载可能有用的还有「重新加载」。桌面版里，证书不受系统信任的网站会出 Chrome 的那页警告。「返回安全连接」回到上一页，没有上一页就回到空白页签。「高级」里写着证书哪里不对，能看证书本身，也能继续前往：这一张证书就此为这个主机放行一周。之后地址前面有红色的「不安全」，点开它可以重新开启警告。坚持要可靠证书的主机没有「继续前往」。网页自己接受不了任何证书，`ctx.browser` 也没有这个方法。

别的插件通过服务使用浏览器。用 `inject: ['browser']` 声明，并从契约取类型：

```ts client
import type { Context } from '@deepseek-ai/cordis'
import type { CardId } from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/component-browser/client/contract'

export const inject = ['browser']

/** Open a browser tab beside a card, or answer why nothing opened. */
export async function openBeside(ctx: Context, near: CardId, url: string): Promise<string> {
  const opened = await ctx.browser.open({ url, near })
  if (opened.status === 'opened') return opened.tabId
  return opened.reason.kind
}
```

| 方法 | 做什么 |
|---|---|
| `open({ url?, cardId?, near?, userInitiated? })` | 开一个页签：不给 `url` 是空白浏览器，给了就打开该网址。它加进打开着的卡 `cardId`，或者开一张新卡，给了 `near` 就开在那张卡旁边。返回页签和它所在的卡，或者没开成的原因：地址不符合 HTTP(S) 规则，或者画布没有加这个页签。 |
| `navigate(tabId, url)` | 让页签显示这个网址。 |
| `goBack(tabId)`、`goForward(tabId)` | 在页签的历史里后退、前进。 |
| `reload(tabId)` | 重新加载当前网址。 |
| `getSnapshot(tabId)` | 页签的地址、标题、是否在加载、能否后退前进、页面是否正显示，以及上一次加载的错误。 |
| `subscribe(tabId, listener)` | 这份快照每次变化后调用 `listener`。 |

除 `open` 外，每个方法返回 `done`，或者 `rejected` 加原因：当前画布上没有这个号的浏览器页签时是 `missing-tab`；没有可后退或前进的记录时、空白页签被要求刷新时是 `unavailable`；地址被拒时是拒绝它的那条规则。HTTP 和 HTTPS 以外的地址、带用户名或密码的地址、应用自己的地址都会被拒。

对话里的 `openatelier.chat/web` 链接由浏览器页签接收，地址规则跟 `open` 一样，只收 HTTP 和 HTTPS。

发给一个此刻没有显示页面的页签的命令不会丢：页签记着它，页面回来后执行。

<a id="understand-the-implementation"></a>
## 理解实现

`src/contract.ts` 是对外契约，发布成 `./client/contract`，因为 `ctx.browser` 只存在于浏览器里：种类、调用方会遇到的数据类型，以及 `ctx.browser` 和它的 `Context` 声明。`src/client/sessions.ts` 是模型。每个页签有一个会话，比页签的界面活得久：它把页签的导航记录保存在画布状态里，响应命令，发布页签的快照。`src/client/service.ts` 在会话之上实现 `ctx.browser`。`src/client/kernel/` 是从 DSH 的 `ui-sidebar-browser` 搬来的浏览器内核：地址规则、历史、网页和桌面两种载体。`src/client/view/` 是页签正文，它订阅会话，发出的也是同一批命令。

页面只在有界面显示它的时候存在。页面挂上来时，会把这期间对页签提出的要求执行掉：一是还没有被加载回答的请求，带网址 `open` 出来的页签靠它立刻加载；二是这个窗口在这次运行里给页签显示过的网址。从磁盘读回的记录则只提供「恢复页面」，不会自己加载，和 DSH 的浏览器一样。

宫格里的「浏览器」和不带网址的 `open()` 开出的是同一个空白页签：两者的记录取自同一处。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 对话接线和页面标注还没有。两者都作为 `ctx.browser` 的新方法到来；对话那边由 `@openatelier/dsh-open-bridge` 调 `open({ url })`。
- 软件退出时请求还没被加载回答的页签，下次启动会直接加载那个网址。其他页签要等「恢复页面」。
- 桌面版里网站对一张画布的浏览器页签的记忆只保留到这次运行结束，不写到磁盘。
- 关于代理的建议写的是 macOS 的设置位置，和 macOS 版 Chrome 一样，在别的系统上也这么写。
- 网站给出受信任的证书时，「不安全」就消失。Chromium 不会重查刚查过不久的证书，所以网站在这段时间里换成坏证书、又换回同一张好证书时，「不安全」会多留一会儿。
- 两个窗口显示同一张画布时，各自显示页签自己的页面。第二个窗口对第一个窗口加载过的页签只提供「恢复页面」。
- DSH 的 `ui-sidebar-browser` 包还在仓库里，处于禁用状态。在删掉它之前，它的内核是本包内核之外的第二份。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
