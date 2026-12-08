# 0034 对话数据接进 sdk

> **状态：** 已完成
> **分支：** `feat/sdk-conversations`

## 背景

对话树卡、对话卡在插件 `plugins/agent-tree`、`plugins/chat` 里，插件只能依赖 `sdk`、`ui`、`testkit`。0018 把到各台 host 的连接 `ctx.hosts` 和共享对话数据 `ctx.conversations` 做在 `client-core`，接口和类型也声明在那里，插件用不上；0018 当时就写明了要挪进 `sdk`，由协议负责人做。

对话树还要几样 0018 没有的：一台 host 上的对话列表（含已归档的）、本机 host 是哪台、断线后下一次什么时候重试和「立即重试」，以及「对话已经开在别的卡里，一键跳过去」（打开服务的 `locate`、`focus`）。

## 用户场景

1. 对话树卡的模型拿一台 host 上的全部对话，自己按目录分组、排序、搜索；打开「显示已归档」时另取带归档的那份。
2. 本机 host 断了，对话树顶上写「连不上，5 秒后重试」，点「立即重试」马上重连。
3. 对话已经开在另一张卡里，在树上点「跳过去」：画布滚到那张卡，那张卡闪一下，切到那个页签；别的卡正放大着就先还原。
4. 插件作者测自己的模型时，给 `createTestModel` 塞假的 `ctx.conversations`、`ctx.hosts`。
5. 端到端测试经测试钩子把 testkit 起的 host 登记进页面。

## 验收标准

### 接口在 sdk 里

- [x] `ctx.hosts`（`HostConnections`）、`ctx.agents`、`ctx.workspaces`（`ServiceProxy`）、`ctx.conversations`（`SharedConversations`）的接口和它们用到的类型都在 `sdk`，插件只依赖 `sdk` 就能用；`client-core` 的 `HostsService`、`ConversationsService` 实现这两个接口，`client-core` 不再导出这些类型。
- [x] 装上 `ctx.hosts` 时顺带提供 `ctx.agents`、`ctx.workspaces`，等于 `ctx.hosts.proxy(agentsContract)`、`ctx.hosts.proxy(workspacesContract)`。
- [x] 浏览器页面启动时装上 `ctx.hosts`、`ctx.conversations`；正式构建里还没有入口登记 host，页面照常打开、控制台没有报错。

### 连接

- [x] 登记 host 时可以标 `isLocal`；`ctx.hosts.local()` 返回标了的那条连接此刻的样子，没有时为 `undefined`。
- [x] 断开、等着重连时，连接的 `nextRetryAt` 是下一次重试的时刻；在连、在线时为 `null`。
- [x] `ctx.hosts.retryNow(address)` 让等着重连的连接马上重试，不等退避，之后再断开照常按退避往后排；在连、在线、被拒、没登记时什么都不做。

### 对话列表

- [x] `ctx.conversations.list(hostId, { shouldIncludeArchived })` 给一份引用：拿到整份之前 `isLoaded` 为假；之后推来的新增、变化、移除都反映出来；没变时 `current()` 是同一个对象。
- [x] 不带归档的那份跟各个对话背后的订阅是同一条；带归档的另开一条，也是几个使用者共用；最后一个放手才撤订阅。带归档的那份不改各个对话（归档的对话照旧按 id 查）。

### 打开服务

- [x] `ctx.open.locate(kind, target)` 返回发起页签那张画布上显示着这个东西的 `{ cardId, tabId }[]`，按接收组件的 identity 认，跟 `request` 认「已经开着」是同一套；没有时是空数组；不看发起组件的 `opens`，只读的页面也照常返回；别的画布上开着的不算。
- [x] `ctx.open.focus(cardId, tabId)` 切到那个页签，别的卡临时放大着先还原（放大的就是这张时不动），回 `{ status: 'focused', cardId, tabId }`；界面把画布滚过去、闪一下这张卡。
- [x] `focus` 在只读的页面上回 `{ status: 'rejected', reason: 'read-only' }`；发起页签那张画布上没有这张卡、卡里没有这个页签时回 `reason: 'not-found'`；这两种画布都不动、界面不滚也不闪。

### 测试工具

- [x] 测试钩子 `openatelierTest.hosts`：`add(endpoint)` 经 `ctx.hosts.add` 登记，`list()` 读各条连接此刻的样子。
- [x] `createTestModel` 能替模型提供 `hosts`、`agents`、`workspaces`、`conversations`，跟 `open` 一样。

## 已定的默认

都按推荐定：

- **类型挪进 `sdk`，`client-core` 不留同名导出**：插件和 `client-core` 都从 `sdk` 拿，只有一个出处。`client-core` 公开导出的变化（给画布线和用它的人看）：
  - 删了 `Conversation`、`ConversationKey`、`ConversationLease`、`ConversationDraft`、`ConversationItem`、`ConversationPhase`、`ConversationSync`、`ConversationWindow`、`DraftImage`、`LocalUserMessage`、`SendResult`、`NewDraftInput`、`HostConnectionInfo`、`HostConnectionState`、`HostEndpoint`、`HostRejection`、`CallOptions`、`HostRef`、`ServiceProxy`、`TopicHandle`、`TopicListener`、`TopicOpeningEvent`，改从 `sdk` 拿。
  - `ConnectionPlatform` 多了必填的 `now()`（算 `nextRetryAt`），入口和测试里建 `HostsService` 的地方都要给。
  - 新增 `FocusEvent` 类型和 `WorkbenchRuntime.subscribeFocus`；画布模型多一条命令 `focusTab`（`public`、`safe`）。
- **客户端也挂 `ctx.agents`、`ctx.workspaces`**，改掉 0018「只挂 `ctx.hosts`」的定法：0018 担心跟 host 那边同名服务的实现分不清，但插件的前端半和后台半是两个入口、两份代码，不会在同一个文件里同时出现；客户端的每次调用都带 `hostId`，读起来就知道是远程调用。对话树、对话卡几乎每个命令都要调它们，每次 `ctx.hosts.proxy(契约)` 是重复的样板。
- **本机 host 靠入口登记时标 `isLocal`**（Mac 客户端从 preload，测试构建经测试钩子），不按地址猜：地址是 `127.0.0.1` 的也可能是别人起的。
- **`nextRetryAt` 用 `ConnectionPlatform.now` 的钟**，跟 `afterDelay` 同一个钟，界面倒计时拿 `Date.now()` 减。
- **`retryNow` 不清退避的档位**：是用户点的一次，host 还没起来时连点几下，不该把之后的自动重试打回最短间隔；再失败照常往后排。
- **`locate` 同步返回、只读；`focus` 回 `FocusResult`**，照 `OpenResult` 带 `status`，不是光 `void`。
- **`locate`、`focus` 的范围是发起页签那张画布**，跟 `request` 一样，来源由框架从调用方的 fiber 认。
- **`focus` 的界面效果单走 `subscribeFocus`**，不进 `OpenEvent`：`OpenEvent` 的 `kind`、`sourceTabId` 是给到达提示的连线用的。滚过去、闪一下用的是联动设置里「在画布上找到这张卡」现成的那两步。
- **「还原放大」抽成 `uncoverCard`**，`openFromTab` 末尾和 `focusTab` 共用。
- **端到端测试怎么接真 host**（对话树卡问过）：Node 那边用 `@openatelier/testkit/node` 的 `startHostProcess` 起 host，页面里 `openatelierTest.hosts.add({ address: host.url, credential: host.credential, isLocal: true })`，再轮询 `openatelierTest.hosts.list()` 等它变成 `online`。测试钩子只在测试构建里有。
- **对话树「对话」分区要的私有目录标记**在 0033：`Workspace.kind`。

## 设计

动到 `sdk`、`client-core`、`workbench`、`testkit` 的公开接口，入口 `apps/web` 跟着改装配。

### sdk

- `hosts.ts`：`HostEndpoint`（多了可选的 `isLocal`）、`HostConnectionInfo`（多了 `isLocal`、`nextRetryAt`）、`HostConnections`（`add`、`get`、`byAddress`、`local`、`whenOnline`、`list`、`subscribe`、`retryNow`、`proxy`）、`ServiceProxy` 及订阅的几个类型；`declare module 'cordis'` 声明 `ctx.hosts`、`ctx.agents`、`ctx.workspaces`。
- `conversations.ts`：从 `client-core` 挪过来的 `Conversation` 一组类型、`SharedConversations`（多了 `list`）、`AgentListOptions`、`AgentListView`、`AgentListLease`；声明 `ctx.conversations`。
- `open.ts`：`OpenService` 多了 `locate`、`focus`，新类型 `OpenLocation`、`FocusResult`。

### client-core

- `HostsService implements HostConnections`、`ConversationsService implements SharedConversations`；`HostConnection` 记 `nextRetryAt`、能 `retryNow`。
- 对话列表：`AgentDirectory` 按带不带归档各一份，引用计数；不带归档的那份同时喂各个对话。
- `OpenRouter.locate`、`OpenRouter.focus`、`OpenRouter.subscribeFocus`；画布命令 `focusTab` = `activateTab` + `uncoverCard`。

### workbench、testkit、apps/web

- `useCanvasLinks` 订 `subscribeFocus`，调 `scrollCardIntoView` 和连线状态的 `flashCard`。
- 测试钩子多 `hosts`；`createTestModel` 的 `TestServices` 多四项，键就是 `ctx` 上的服务名。
- `apps/web` 启动时建 `HostsService`、`ConversationsService`，把 `ctx.hosts` 交给测试钩子。

## 验收记录

浏览器单测（`pnpm exec vitest run --project browser <文件>`）：

| 验收标准                                            | 怎么验的                                                                                                                                                                                                 |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 接口和类型在 sdk 里，client-core 实现它们、不再导出 | `pnpm check` 的类型（`HostsService implements HostConnections`、`ConversationsService implements SharedConversations`）、依赖边界、没人用的代码三项通过；`packages/sdk/src/hosts.ts`、`conversations.ts` |
| 顺带提供 `ctx.agents`、`ctx.workspaces`             | `client-core/src/hosts/host-connection.test.ts`「本机 host 和常用代理」：「装上 ctx.hosts 时顺带提供 ctx.agents、ctx.workspaces 两个代理」                                                               |
| 页面启动时装上，控制台没有报错                      | `tests/e2e/web-entry.spec.ts`「浏览器端页面能打开，脚本执行了，控制台没有报错」（Chromium 端到端）                                                                                                       |
| `isLocal` 和 `local()`                              | `host-connection.test.ts`「登记时标了 isLocal 的就是本机 host；没标的都不是」                                                                                                                            |
| `nextRetryAt`                                       | `host-connection.test.ts`「等着重连时给出下一次重试的时刻；在连、在线时为 null」                                                                                                                         |
| `retryNow`                                          | `host-connection.test.ts`「立即重试：……退避档位照旧往后排；在线、在连、没登记时什么都不做」；被拒时不重试在「hello 被拒：……不再重连」                                                                    |
| 对话列表的引用                                      | `client-core/src/conversations/conversations-service.test.ts`「对话列表」：「拿到整份之前 isLoaded 为假……没变时是同一个对象」                                                                            |
| 列表的订阅共用、带归档的不改对话                    | 同一组：「不带归档的列表跟对话共用一条订阅；带归档的另开一条……」「带归档的列表不改各个对话：归档的对话照旧按 id 查」                                                                                     |
| `locate`                                            | `client-core/src/runtime/open-router.test.ts`「locate：发起页签那张画布上显示着这个东西的页签……」；只读照常在「只读的页面：……」                                                                          |
| `focus` 切过去、还原放大、界面滚过去闪一下          | `open-router.test.ts`「focus：切到那个页签，别的卡临时放大着先还原……」；`workbench/src/links/links.test.tsx`「ctx.open.focus 切到滚出去的卡：画布滚过去、卡闪一下……」                                    |
| `focus` 被拒                                        | `open-router.test.ts`「focus：发起页签那张画布上没有这张卡、卡里没有这个页签：拒掉……」；只读在「只读的页面：……」                                                                                         |
| 测试钩子的 `hosts`                                  | `apps/web/src/test-hook.test.ts`「登记 host 走 ctx.hosts：登记了就列得出来，在连，标没标本机照登记的」                                                                                                   |
| `createTestModel` 提供四项服务                      | `testkit/src/test-model.test.ts`「给了的服务模型在 create 里就能用，没给的不在 ctx 上」；卡片夹具 的「链接」模型测试照旧过                                                                               |
