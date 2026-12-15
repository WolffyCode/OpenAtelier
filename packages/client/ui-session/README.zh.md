---
description: "面向 Session Controller 列表、交互状态与逐会话上下文的 React 与 Slot 适配器。"
kind: "package-reference"
---
# @deepseek-ai/dsh-client-ui-session

[English](README.md) | 中文

## 概述

使用本包可通过标准 Slot 钩子公开 Session catalog 与 retain 信息。它按 `SessionBinding` 物化钩子和 prop，而 `SessionProvider` 可以继承外围 binding 或绑定显式 `SessionReference`。它拥有进程本地的 pending-interaction 策略，但不拥有 Controller transport、历史或 reference。

领域插件通过 `ctx.uiSession.registerPendingInteraction(precedence)` 发布等待用户处理的请求，`ctx.uiSession.pendingInteractions` 以只读方式提供每个 Session 优先级最高的请求。会话状态表与 `useSessionStatus` 归 [`dsh-client-ui-session-status`](../ui-session-status/README.zh.md) 所有。

## 目录

- [访问 Hook](#access-hooks)
- [子服务](#sub-services)
- [会话界面](#session-surfaces)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="access-hooks"></a>
## 访问 Hook

本包注入 Client `remoteAccess` 服务，并在其 `source()` 之上发布会话访问 Hook：根作用域的 `useSessionAccess(sessionId, action)` 回答某一个 Session 资源上的访问，Session 作用域的 `useAccess(action)` 回答所绑定 Session 资源上的访问；`global` 资源上的答案是另一个 Hook `useRemoteAccess(action)`，两者互不遮蔽。`ctx.uiSession.whenAccess(sessionId, action, callback)` 是 `useSessionAccess` 在 JS 侧的对应：当前 Peer 能在该 Session 上调用 `action` 期间保持回调的效果，语义同 `ctx.remoteAccess.whenAccess`。SessionMaybe 作用域的 `useAccess(action)` 在未绑定 Session 时返回 `undefined`，调用方将其视为不允许；需要 `global` 资源上的判断时读 `useRemoteAccess`。快照语义归 [`dsh-api-remote-access`](../../api/remote-access/README.zh.md#client-face)。

<a id="sub-services"></a>
## 子服务

`ctx.uiSession` 的类型是 `UiSessionService`。以 Cordis 服务 `uiSession.x` 提供子服务 `x`、并以 `ctx.uiSession.x` 读取的包，把成员 `x` 声明合并进该接口；[`dsh-client-ui-session-status`](../ui-session-status/README.zh.md) 就以这种方式提供 `ctx.uiSession.sessionStatus`。

<a id="session-surfaces"></a>
## 会话界面

`ctx.uiSession.surfaces` 登记每一处已挂载的对话：`conversation.content` Factory 登记它的根，整页是 `main`，其余是 `embedded`，并带上宿主给的实例身份、是否在屏幕上和是否正在看。它回答四个问题。`viewing` 是正在读的会话，给阅读状态用。`shown` 是有任何界面的会话。`commandTarget` 是窗口级命令作用的会话：默认是拿着键盘焦点的那处界面，没有就是最后操作过、还在屏幕上的那处，再没有就是在屏幕上的整页；自己管焦点的宿主登记一个焦点持有者，由它的 `commandInstance` 指定命令对象，不再兜底。`claimsDrop(target, receiver)` 把外部拖放交给落点下面最里层那处界面里的接收者；落在所有界面外面时，只有在屏幕上的整页接收，登记了焦点持有者时谁都不接收。`mainView` 持有只剩本义：整页主栏显示哪个会话。

<a id="model-experience"></a>
## 模型体验

无，因为本包适配浏览器侧 Session 状态，不注册任何面向模型的内容。

#### KV Cache 影响

无；Session selector 与 Slot scope 不会组装模型请求。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **Pending interaction 是进程本地投影**——浏览器重连后，所属 Remote waterfall（瀑布式事件）必须重放仍未完成的请求。


<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
