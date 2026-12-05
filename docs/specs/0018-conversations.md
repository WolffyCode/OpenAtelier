# 0018 客户端连接和共享对话数据

> **状态：** 已完成
> **分支：** `feat/conversations`

## 背景

协议和对话契约（需求 0016）定好以后，客户端还缺两样才能让一段对话从头到尾跑通：

1. **到 host 的连接**：握手、断线重连、心跳、请求、订阅，以及按契约生成的调用代理。没有它，客户端只能自己拼帧。
2. **共享的对话数据**：画布上每个页签一个模型实例，同一个对话开在两张卡里时，如果各订各的，就是两份数据、两条订阅，草稿和加载到哪都对不上。要有一层按对话共享的数据，几处使用者共用一份。

这一份只做界面以外、主链路要用的部分，没有任何界面。行为照内部引擎 0.19.1 的客户端（它怎么同步订阅、怎么合并条目、怎么处理自己刚发的消息、怎么暂存换提供方），比它多出来的规则这次不做。

## 用户场景

这一份没有界面，用户场景就是后面的界面和无头验收怎么用它：

1. 入口启动时登记本机 host 的地址和凭据，客户端连上它、认下它报的 hostId；断网、host 重启后自己重连，订阅自己续上。
2. 对话卡看得见时用 `ctx.conversations.acquire(key, { isFull: true })` 拿到这个对话的条目、排队和对话本身；看不见时放手全文、只留标题和状态；两张卡开同一个对话只有一条订阅。
3. 新建对话：先建一份草稿（客户端生成对话 id），选目录和提供方、写第一条消息，发出去时建出对话；建失败文字还在，可以重发。
4. 已有对话里发消息：自己的消息马上出现一条「发送中」，回声到了原地换成真的；运行中按调用方给的方式打断、插话或排队。
5. 在已有对话里暂存换提供方，下一条消息连同切换一起提交。
6. 往上翻历史，翻到的老条目几处共用。
7. 无头验收在 Node 里起一个客户端，连真实的 host 跑完上面这些。

## 验收标准

客户端连接：

- [x] 每个登记的地址一条连接，状态是 `connecting`、`online`、`offline`、`rejected` 之一，带 `hostEpoch` 和各服务的可用状态（`welcome` 里一份，之后跟着 `host.status` 变）；`hello` 被拒时变成 `rejected`、不再重连。登记只给地址和凭据，hostId 认第一次 `welcome` 里 host 报的；认过以后这个地址上换了一台 host，这次连接不用、按退避再试，不改认。
- [x] 断开后按 1.5 秒起每次翻倍、最多 30 秒的退避重连，不加抖动；连上一次就从头算起。开传输后 15 秒还没收到 `welcome` 就断开重连。在线时每 10 秒发一次 `ping`、等 15 秒，等的时候收到任何帧都算活着；连着两次什么都没收到就断开重连。
- [x] 请求在线时直接发；在连（`connecting`）时排着，连上就发，最多等 60 秒，这次没连上或超时回 `UNAVAILABLE`；断开等重连（`offline`）、被拒时直接回 `UNAVAILABLE`、不发出去；发出后断线回 `UNKNOWN_OUTCOME`；host 回的错误变回 `RemoteError`。入参在发出前、出参在收到后按契约校验。
- [x] 订阅是持久的：断线重连、`sub.reset`、`prevSeq` 大于手里的 `seq`（中间缺了）或者换了 `epoch` 时自动带游标重订，`seq` 不比手里新的当重复丢掉；还没连上过的 host 上的订阅先挂着，连上再订；`hostEpoch` 变了，序号由 host 编的话题扔掉游标要整份；服务不可用时等它恢复再订；host 拒了的订阅下一次重连时再订。调用方只看到开场（整份或补缺）和增量。
- [x] 按契约生成的调用代理：`ctx.hosts.proxy(契约)` 的 `call(方法名, 入参)`、`watch(话题名, 参数, 订阅方)`，入参、参数是 host 的入参多一个 `hostId`，类型全部来自契约。
- [x] 传输、定时器、UUID 都是注入的接口，`client-core` 里没有 WebSocket、计时器、crypto 的类型；浏览器和 Node 24 的全局 `WebSocket` 都能直接注入。在 Node 里能起无头客户端。

共享对话数据：

- [x] 按 `(hostId, agentId)` 每个对话一份，引用计数：两个使用者只有一条订阅，最后一个放手才释放。只在至少一个使用者要全文时才订条目流和排队；全文放手后条目留在内存里，再要时从游标续。
- [x] 对话本身来自每台 host 一条不带过滤的 `agents.list` 订阅；列表里没有的（归档了，或者后台没有）按 id 查一次，查不到是 `missing`。
- [x] 条目窗口：开场整份时整段替换，补缺时逐条并进来；增量按 `id` 原地替换、按 `position.seqStart` 排序；往上翻用 `agents.fetchTimeline` 的 `before`，并进共享窗口，几处同时翻只发一次请求，窗口在这期间被替换过就扔掉那一页。
- [x] 排队镜像 `agents.queue`，含挂起状态。
- [x] 新对话：草稿的对话 id 由客户端生成（UUID），草稿里有目录、提供方选择和输入的文字；没选目录、没选提供方、没有内容时发不出去；发出时调 `agents.create`，失败回到草稿、文字还在，用同一个 `agentId` 和 `messageId` 重试；结果不明时连上后先 `agents.get` 再决定：有就算建成，没有就用同一份请求重发。
- [x] 已有对话发消息：有暂存的切换时调 `agents.switchProvider`，否则 `agents.send`，`activeTurnBehavior` 由调用方明确给出。自己刚发的消息立即出现一条「发送中」，host 收下后标成「已发」，回声的 `message.user` 带着同一个 `messageId` 时原地换掉；一直没回声的保留，整段替换也不丢；排进队列或失败时去掉，失败时文字回到草稿（期间改过草稿就不放）。
- [x] 暂存换提供方只在这个客户端的内存里；选回现在的提供方就是取消；对话在别处已经换到目标提供方时自动作废；运行中提交的切换排到这一轮之后；失败时暂存还在。
- [x] 草稿这次只放在内存里（刷新就没了），持久化以后做（见「设计」）。
- [x] `client-core` 的行覆盖率不低于 90%；`pnpm check:merge` 通过。

## 设计

### 要解决的问题

- 界面、对话卡、无头客户端都要经同一套连接调 host，不能各自拼帧、各自处理断线。
- 断线、host 重启、积压超限这些情况下，订阅要自己续上，调用方不用知道发生过什么，只看到「从这里开始的数据」。
- 同一个对话在一个客户端里只有一份数据、一条订阅；草稿、暂存的切换、往上翻到的老条目几处共用。
- `client-core` 要能在浏览器、Node、以后的手机里跑，所以平台能力都从外面注入。

### 接口

都从 `@openatelier/client-core` 导出，无头客户端在 `@openatelier/testkit/headless`。

**连接 `ctx.hosts`（`HostsService`）**

```ts
const hosts = new HostsService(root, {
  platform: { connect, afterDelay }, // 开传输、定时器
  identity: { clientId, kind: 'window' | 'page' | 'shell', version }, // hello 里的客户端身份
});
const remove = hosts.add({ address, credential }); // 登记并开始连；返回撤掉的函数
const hostId = await hosts.whenOnline(address); // 等第一次连上，拿到 host 报的 id
hosts.byAddress(address); // { address, hostId, state, hostEpoch, hostVersion, services, rejection }
hosts.get(hostId); // 同上，按 hostId 找
hosts.list();
hosts.subscribe(listener); // 任何一条连接变了

const agents = hosts.proxy(agentsContract);
await agents.call('create', { hostId, agentId, workspaceId, provider, message });
const handle = agents.watch(
  'timeline',
  { hostId, agentId, resumeFrom },
  { onOpening, onEvent, onClosed },
);
handle.cursor(); // 手里的游标
handle.close();
```

- 传输是 `TransportConnector = (address, { onOpen, onMessage, onClose }) => { send, close }`；`createWebSocketConnector(WebSocket)` 把平台的 WebSocket 包成它。`WebSocketLike` 只写了用到的那几个成员、事件参数写成 `unknown`，浏览器和 Node 24 的全局 `WebSocket` 都满足它（客户端和 Node 两个类型检查程序都编译过 `headless-client.ts`）。
- 订阅方 `TopicListener`：`onOpening({ mode, reason, data, cursor })`，每次（重新）订上都调一次，`mode` 是 `snapshot` 时整段替换、`changes` 时只补缺；`onEvent(event, cursor)`；`onClosed(error)` 只在 host 拒了、或者推来的数据不合声明时调，服务不可用不算。
- `resumeFrom` 不是话题的参数：带上时从这个游标续，对话卡看不见以后又看得见时用。
- 入参是空对象的方法和话题（`host.status`、`agents.listProviders`）只写 `hostId`：zod 给空对象的输入类型是 `Record<string, never>`，直接跟 `hostId` 交叉就写不出合法的入参，代理的类型把这种情况换成只要 `hostId`。
- 还没有连接报过这个 hostId 时（刚启动、页签恢复出来的对话已经知道 hostId，连接还没收到 `welcome`），`call` 回 `UNAVAILABLE`，`watch` 先挂着，那台 host 连上了再订。

**共享对话数据 `ctx.conversations`（`ConversationsService`）**

```ts
const conversations = new ConversationsService(root, { hosts, randomUUID });
const draft = conversations.createDraft({ hostId, workspaceId, choice }); // 后两个可省；返回一份引用，key.agentId 是新生成的 UUID
const lease = conversations.acquire(key, { isFull: true }); // isFull：要不要条目和排队
conversations.get(key); // Conversation 快照，变了换新对象
conversations.subscribe(key, listener);
conversations.setDraft(key, { text, images, workspaceId, choice }); // 目录、选择只在草稿阶段能改
conversations.stageSwitch(key, choice); // 给 null 是取消
await conversations.send(key, { activeTurnBehavior }); // 'created' | 'sent' | 'queued' | 'switched'
await conversations.loadOlder(key);
lease.release();
```

`Conversation` 是 `{ hostId, agentId, phase, agent, window, queue, draft, stagedSwitch, sync }`：

- `phase`：`draft` 草稿、`creating` 正在建、`live` 后台有、`missing` 后台没有。
- `agent`：协议的 `Agent`，来自 `agents.list`。
- `window`：`{ epoch, items, start, end, hasOlder, isLoadingOlder }`。`items` 里是 host 的条目（按 `seqStart` 排）加上还没回声的本地消息（排在最后）；本地消息是 `LocalUserMessage`，`kind` 也是 `message.user`，`position` 为 `null`、多一个 `delivery: 'sending' | 'sent'`。条目的 `at` 按协议负责人的说明理解为「这一条最后一次更新的时间」，客户端不靠它排序。
- `sync`：`idle` 没人要全文、`loading`、`live`、`offline` 断线、`error` 条目流被拒。

`ctx.hosts`、`ctx.conversations` 的类型这次声明在 `client-core`（`declare module 'cordis'`）。插件只能依赖 `sdk`，对话卡插件要用 `ctx.conversations` 时，它的接口要挪进 `sdk`，那是一次协议变更，到时由协议负责人做。

### 行为和依据

照内部引擎 0.19.1 的客户端（`packages/client`、`packages/app`）：

| 行为               | 引擎的做法                                                                                                                                                                                                                                                                               | 这里                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 同一份数据一条订阅 | 同步登记表按资源分区，第一个使用者开订阅、最后一个走时关（`packages/client/src/sync/registry.ts`）                                                                                                                                                                                       | 连接层持久订阅；对话按 key 一份记录，引用计数                                                               |
| 断线重连后续订     | 断线时数据标成过期，连上后每个分区自己带游标重订；被 host 拒过的也再试（同上，`disconnected`、`connected`）                                                                                                                                                                              | 一样                                                                                                        |
| 序号接不上         | 同一个 `epoch` 里 `seq` 不比手里新的丢掉；`epoch` 不同、或者 `prevSeq` 大于手里的 `seq`，按游标追赶；其余照收（`packages/client/src/sync/registry.ts:444`～`:463`）                                                                                                                      | 一样，追赶就是带游标重订                                                                                    |
| host 拒了          | 不自动重试，等重连或手动重试（同上，`fail`）                                                                                                                                                                                                                                             | 告诉订阅方，下一次重连时再订                                                                                |
| 对话列表           | 每台 host 订全部没归档的对话，按目录分组、排序、搜索都在界面里做                                                                                                                                                                                                                         | 每台 host 一条不带过滤的 `agents.list`；不在列表里的按 id 查                                                |
| 往上翻             | 只接跟现在最老那头接得上的一页，窗口被替换过就扔掉（`docs/timeline-sync.md`「Resume behavior」）                                                                                                                                                                                         | 一样；几处同时翻共用一次请求                                                                                |
| 自己刚发的消息     | 发出就有一行；回声带同一个 `clientMessageId` 时换成它；请求失败、或者排进了队列时去掉；收下了却一直没回声的保留，整段替换也不丢（`packages/app/src/composer/actions.ts` 的 `dispatchComposerAgentMessage`，`docs/timeline-sync.md`「Projected pages reconcile with live presentation」） | 一样；协议里的 `messageId` 就是引擎的 `clientMessageId`                                                     |
| 发送时的输入框     | 先清空，失败时只在这期间没再输入过才把文字放回去；文字去掉两头空白，空的不发（`packages/app/src/composer/submit.ts`）                                                                                                                                                                    | 草稿记版本号，同样的规则                                                                                    |
| 新对话             | 第一条消息的 id 每份草稿固定一个，失败回到草稿可以重发；建对话结果不明时重连后再提交（`packages/app/src/composer/draft/create-flow.ts`，`packages/client/src/creation/index.ts`）                                                                                                        | 失败回到草稿、同一个 `agentId` 和 `messageId` 重试；结果不明时连上后先 `agents.get`，没有再用同一份请求重发 |
| 暂存换提供方       | 只在客户端内存里；选回现在的提供方就清掉；发送时目标等于现在的提供方就不用它；运行中有暂存时走排队；提交后只在暂存没被改过时清掉（`packages/app/src/composer/provider-switch/store.ts`，`packages/app/src/composer/index.tsx`）                                                          | 一样；目标等于现在的提供方时直接清掉                                                                        |

连接本身照引擎的客户端（`packages/client/src/daemon-client-core.ts`，下面的行号都是 0.19.1 的）：

- **退避**：1.5 秒起每次翻倍，最多 30 秒，不加抖动；连上一次从头算（`:1268`、`:1269`，`armReconnectTimer` `:8575`～`:8592`，连上时清零 `:8675`）。
- **连接超时**：开始连以后 15 秒还没握手成功，断开、按退避重连（`:1277`，`armHandshakeTimeout` `:8105`）。
- **连接中的请求**：在连的时候请求排着，连上就发（`:2474`，连上时 `flushPendingSendQueue` `:8685`）；最多等 60 秒，就是一次调用的默认超时（`:1271`、`:1290`），超时回 `UNAVAILABLE`；这次连接没成（含上面 15 秒的连接超时）时排着的全部失败（`:8514`），回 `UNAVAILABLE`。所以排着的请求实际上最多等到这一次连接尝试结束。断开以后、下一次重连开始之前不排，直接失败（`:2495`）。
- **心跳**：在线后每 10 秒发一次 `ping`、等 15 秒，`pong` 回来过 10 秒再查；等的时候收到任何一帧也算活着；连着两次什么都没收到才断开重连；任何时候收到一帧都把连续失败清零（`:1279`、`:1280`、`:1287`，`tickLivenessHeartbeat` `:2962`，`recordTransportActivity` `:2035`，`recordLivenessFailure` `:8625`）。host 那边也照引擎（第一次 `ping` 之后 45 秒收不到任何帧就断开）；客户端在线时最多隔 25 秒（等 15 秒加隔 10 秒）一定发一次 `ping`，不会被它误断。

hostId 照引擎的客户端：

- 引擎的客户端登记 host 时只有地址，连上后记下 host 在握手回复里报的 id（`packages/client/src/daemon-client-core.ts:8671`），新加的 host 按这个 id 建记录；同一个地址以前记在另一个 id 下的，并到新的 id 名下（`packages/app/src/types/host-connection.ts:310`～`:333`）。
- 已经有 id 的 host 再连，连到的 host 报的 id 对不上，这次连接不用（报「Connection resolved to X, expected Y」），等下一次再试；只有 id 还是占位的才改认新的（`packages/app/src/runtime/host-runtime.ts:1253`～`:1261`）。
- 这里：登记只给地址和凭据；第一次 `welcome` 认下 host 报的 id；之后同一个地址连到了报别的 id 的 host，断开、按退避再试，不改认，也不算被拒。

### 草稿只放内存

草稿（文字、图片、目录、提供方选择）这次只在 `ctx.conversations` 的内存里，刷新页面就没了；刷新后打开一个没建成的草稿的对话 id，查不到，是 `missing`。持久化（浏览器里存 IndexedDB、按 `(hostId, agentId)` 一份，草稿页签恢复后先 `agents.get` 看有没有建成）是浏览器入口的平台能力，以后做。

### 没选的做法

- **在客户端挂 `ctx.agents`、`ctx.workspaces` 这类跟服务同名的代理**：host 那边会往自己的 `Context` 上挂同名服务的实现，两边同名会让代码读起来分不清在哪一侧。所以只挂 `ctx.hosts`，代理用 `ctx.hosts.proxy(契约)` 拿。
- **代理生成成 `agents.create(...)` 这样的对象方法**：按契约的键动态造出带类型的对象，TypeScript 推不出来，要做类型断言；`call('create', …)` 的类型完全来自契约，不用断言。
- **`agents.list` 按在用的对话过滤（过滤条件取并集）**：每多一个对话就要重订一次、重拿整份；引擎的客户端也是订全部再在客户端过滤。
- **登记时要求 hostId，`welcome` 报的对不上就拒绝**：引擎登记 host 时只有地址，id 认它报的；所以这里也不要求，对不上时只是这次连接不用。
- **订阅失败按退避重试**：引擎只对传输失败退避，host 拒了不重试。这里的传输失败就是断线，由连接的重连管，所以订阅层不再另设退避。
- **无头客户端放进 testkit 的入口**：插件的模型测试在核心程序里导入 testkit 的入口，那里没有 `WebSocket`、`setTimeout` 的类型，所以放在子路径 `@openatelier/testkit/headless`。
- **这次就在 `apps/web` 里装配**：浏览器页面还拿不到 host 的地址和凭据（配对、本机凭据在后面的需求里），装上也连不了；等那时连同 `HostDirectory` 一起装。

### 无头客户端

```ts
import { startHeadlessClient } from '@openatelier/testkit/headless';

const client = startHeadlessClient({ endpoints: [{ address, credential }] });
const hostId = await client.hosts.whenOnline(address); // 或者 client.hosts.byAddress(address)?.hostId
// client.hosts、client.conversations、client.root
await client.close();
```

平台能力取运行环境的全局对象（`WebSocket`、`setTimeout`、`crypto.randomUUID`），浏览器和 Node 24 都有。

### 怎么验证

浏览器单测，用 `client-core` 里的帧级假对端（`src/hosts/testing.ts`：记下客户端发来的每一帧，按脚本推帧、开、断，配假时钟）：

- `src/hosts/host-connection.test.ts`：握手和认 hostId、被拒、换了一台 host、退避、连接超时、心跳、请求（排队、三种错误）、持久订阅的续订、重订、去重、`hostEpoch`、服务不可用、还没连上的 host 上先挂着。
- `src/hosts/pending-requests.test.ts`：排着的请求 60 秒的上限。
- `src/hosts/transport.test.ts`：WebSocket 包装。
- `src/conversations/timeline-window.test.ts`：条目窗口的纯规则。
- `src/conversations/conversations-service.test.ts`：引用计数、对话本身、条目窗口、排队、新对话、发消息、暂存切换。
- `packages/testkit/src/headless-client.test.ts`：无头客户端用平台的 WebSocket 起得来。
- `packages/testkit/src/node/headless-client.test.ts`（Node 项目）：无头客户端连 testkit 起的真 host 进程（带示例插件的入口），认下 hostId、订到 `host.status`、调通 `example.echo`。

对话主链路连真实 host 的无头验收（建对话、条目流、换提供方……）等对话服务接上内部引擎以后另做。

## 验收记录

测试文件都在 `packages/client-core/src/` 下，除非另写路径；「」里是 `describe` 和测试名。

| 验收标准                                                 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 连接的四种状态、认 hostId、`hostEpoch`、服务可用状态     | `hosts/host-connection.test.ts`「握手」：连上后先发 hello……认下 host 报的 id……、host.status 推来的变化……、hello 被拒……、认过 id 以后这个地址上换了一台 host……、收到解析不出来的帧就断开重连、撤掉登记就断开……                                                                                                                                                                                    |
| 退避、连接超时、心跳                                     | `hosts/host-connection.test.ts`「断线重连」：退避照内部引擎……（纯规则）、断开后按退避重连（假时钟）……、开传输后 15 秒还没收到 welcome……、心跳照内部引擎……、等 pong 时收到别的帧也算活着……                                                                                                                                                                                                        |
| 请求：排队、`UNAVAILABLE`、`UNKNOWN_OUTCOME`、错误和校验 | `hosts/host-connection.test.ts`「请求」五条；`hosts/pending-requests.test.ts`（60 秒上限）                                                                                                                                                                                                                                                                                                       |
| 持久订阅                                                 | `hosts/host-connection.test.ts`「持久订阅」：断线重连后带游标重订……、sub.reset 时……、照内部引擎判序号……、来源换了 epoch……、还没连上过的 host 上的订阅先挂着……、hostEpoch 变了……、服务不可用时……、host 拒了订阅……、推来的数据不合声明……、退订后……                                                                                                                                                 |
| 调用代理按契约生成、多一个 `hostId`                      | `hosts/host-connection.test.ts`「调用代理」：方法名、话题名写错、少了 `hostId` 时 `@ts-expect-error` 守住类型检查；「请求」入参是空对象的方法和话题只要 hostId；「请求」「持久订阅」两组都经 `ctx.hosts.proxy(agentsContract)` 调                                                                                                                                                                |
| 平台能力注入，Node 里能起无头客户端                      | `hosts/transport.test.ts`；`packages/testkit/src/headless-client.test.ts`（浏览器的真 WebSocket）；`packages/testkit/src/node/headless-client.test.ts`（Node 24 的全局 WebSocket 连 testkit 起的真 host 进程：握手认 hostId、订 `host.status`、调 `example.echo`）；`client-core` 在核心类型检查程序里（没有 DOM、Node 的类型）编译通过；`headless-client.ts` 在客户端和 Node 两个程序里都编译过 |
| 引用计数、只在要全文时订                                 | `conversations/conversations-service.test.ts`「引用计数和订阅」三条                                                                                                                                                                                                                                                                                                                              |
| 对话本身来自列表，不在列表里的按 id 查                   | `conversations/conversations-service.test.ts`「对话本身」三条                                                                                                                                                                                                                                                                                                                                    |
| 条目窗口                                                 | `conversations/timeline-window.test.ts` 全部；`conversations/conversations-service.test.ts`「条目窗口」两条                                                                                                                                                                                                                                                                                      |
| 排队镜像含挂起                                           | `conversations/conversations-service.test.ts`「排队」                                                                                                                                                                                                                                                                                                                                            |
| 新对话                                                   | `conversations/conversations-service.test.ts`「新对话」五条                                                                                                                                                                                                                                                                                                                                      |
| 已有对话发消息、本地回声                                 | `conversations/conversations-service.test.ts`「已有对话发消息」四条                                                                                                                                                                                                                                                                                                                              |
| 暂存换提供方                                             | `conversations/conversations-service.test.ts`「暂存换提供方」四条                                                                                                                                                                                                                                                                                                                                |
| 草稿只放内存                                             | 本文「设计」一节写明；`ctx.conversations` 没有任何存储接口                                                                                                                                                                                                                                                                                                                                       |
| 覆盖率和 `pnpm check:merge`                              | 合进 alpha（bb25c49，host 骨架）以后 `pnpm check:merge` 在分支上通过（12 项全过，含 Chromium 端到端）；`client-core` 只算自己的单测行覆盖率 96.8%，其中 `src/hosts/` 98.5%、`src/conversations/` 98.1%                                                                                                                                                                                           |
