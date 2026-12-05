# 0019 host 骨架

> **状态：** 已完成
> **分支：** `feat/host-skeleton`

## 背景

协议（[0016](0016-contract-core.md)）定好了帧、错误码和服务的写法，`sdk` 里有插件后台半用的 `ctx.remote` 接口，但 host 还是空的：没有进程入口，没有人收客户端的帧，插件后台半也没地方挂。内部引擎插件、客户端连接、主链路无头验收都等着它。

这一份只做让一段对话从头到尾跑通要用的那部分 host：进程入口、`ctx.remote` 和背后的连接管理、一种测试用的窗口凭据，以及给以后的测试用的「起一个真实 host 进程」的工具。行为照内部引擎（0.19.1）的做法；比它多出来的规则（配对、风险检查、审计这些）这次不做，见文末「这次不做」。

## 用户场景

这一份没有界面，用户场景是后面几份需求怎么用它：

1. 内部引擎插件的后台半作为内置插件静态装进 host，`inject: ['remote']`，经 `ctx.remote.provide(agentsContract, 实现)` 提供对话服务；引擎还在启动时把服务标成不可用，起好了再标回来。
2. 客户端连接 host：发 `hello`，拿到 `welcome`；调方法、订阅话题；断线重连后带游标续订。
3. 测试（host 契约测试、无头验收、端到端）用 `@openatelier/testkit/node` 起一个真实的 host 进程：临时数据目录、随机端口、测试凭据，等它报 `READY` 后直接连。

## 验收标准

进程和入口（`apps/host`）：

- [x] host 起好后在标准输出打一行 `READY {"hostId":…,"port":…}`，之后不往控制台写任何东西，日志写进 `$OPENATELIER_HOME/logs/host.log`。
- [x] `hostId` 第一次启动时生成（`host_` 开头），存在 `$OPENATELIER_HOME` 下，重启后不变；`hostEpoch` 每次启动都换。
- [x] 同一个数据目录已经有 host 在跑时，第二个 host 打印正在跑的那个的地址后退出，不动它；锁里的进程已经不在了，新的 host 接过锁照常启动。
- [x] `OPENATELIER_PORT` 指定的端口被占时直接报错退出，不换端口；给 0 时用随机端口，实际端口写进 `READY`。
- [x] 收到 SIGTERM、或者标准输入关闭时，先停插件、再关监听、释放锁，退出码 0；插件 10 秒还没停完就直接退出，退出码 1。
- [x] 继承来的、这次不用的 `OPENATELIER_*` 环境变量被删掉；没给 `OPENATELIER_HOME` 时数据目录是 `~/.openatelier`。

握手和心跳：

- [x] 连上后 15 秒内没收到 `hello` 就断开。
- [x] 协议版本不一致回 `hello.rejected { reason: 'protocol-mismatch' }`，凭据不对回 `hello.rejected { reason: 'bad-credential' }`，然后断开；通过回 `welcome`：`hostId`、`hostEpoch`、`hostVersion`、`role: 'window'`、各服务的可用状态。
- [x] 收到 `ping` 回 `pong`。照引擎的心跳租约：第一次收到 `ping` 后领 45 秒租约，之后收到任何帧都续；每 10 秒查一次，到期的连接直接断开；没 `ping` 过的连接不因心跳断开（测试用注入的时钟，不真等）。
- [x] 设了 `OPENATELIER_TEST_CREDENTIAL_FILE` 时 host 启动就签一份窗口凭据写进那个文件（权限 0600），`hello` 带它才放行；没设时没有任何凭据能连上。

方法调用：

- [x] 入参不合 schema 回 `INVALID_INPUT`；没有这个方法回 `NOT_FOUND`；服务不可用回 `UNAVAILABLE`。
- [x] 实现抛 `RemoteError` 时原样回给客户端；抛别的异常、或者出参不合 schema 时回 `INTERNAL`，异常文字不外送，记进日志。

订阅：

- [x] 订阅回 `sub.open`；开场数据回来之前实现推的事件先攒着，开场之后序号来源是 `source` 的话题丢掉 `seq` 不比开场新的。
- [x] `source` 话题带游标续订时只补游标之后的；之后每条 `sub.event` 的 `prevSeq` 等于上一条的 `seq`。
- [x] `host` 话题由 host 编号（`epoch` 是 `hostEpoch`），重订一律回整份。
- [x] 照引擎：一条连接还没写出去的数据超过 64 MiB 时直接断开这条连接（它的订阅随之撤掉，客户端重连后带游标重订）；实现调 `sink.reset()` 时发 `sub.reset { reason: 'epoch-changed' }`、撤掉这条订阅。
- [x] 退订、断线、host 停止时调订阅的 `dispose()`；服务变成不可用时，它的订阅收到 `sub.closed`（带 `UNAVAILABLE`）。
- [x] 内置的 `host` 服务的 `status` 话题给出各服务的可用状态，`setStatus` 一变就推。

测试工具和检查：

- [x] `@openatelier/testkit/node` 能起一个真实的 host 进程（临时数据目录、端口 0、测试凭据），等到 `READY` 后返回地址和凭据，停止时清理干净；上面每一条都经它在真实进程上验过。
- [x] `pnpm check:merge` 通过。

## 设计

### 谁管什么

| 位置                         | 管什么                                                                                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/host-core`         | cordis 根上下文；`ctx.remote`（`RemoteService` 的实现）和内置的 `host` 服务；WebSocket 服务和连接管理；`hostId`；窗口凭据；日志写进文件；装插件和按顺序停                                 |
| `apps/host`                  | 进程入口：读环境变量、删掉不用的、抢锁、建 host-core、装内置插件的后台半（现在一个都没有）、监听、打 `READY`、收到 SIGTERM 或标准输入关闭时停                                             |
| `packages/testkit/src/node/` | 子路径 `@openatelier/testkit/node`：起真实 host 进程的工具 `startHostProcess`，和直接收发协议帧的客户端 `connectProtocolClient`；只在 Node 里跑，归 `tsconfig.host.json` 和 Node 测试项目 |

### host-core 的导出

```ts
const host = await createHost({
  home, // 数据目录：hostId、日志在这里
  port, // 0 = 随机
  hostVersion,
  testCredentialFile, // 可选：签一份窗口凭据写进这个文件
  timers, // 可选：握手超时、心跳租约用的时钟和计时器，测试注入
});
host.hostId;
host.hostEpoch;
await host.install([enginePlugin]); // 装插件的后台半，等它们都起好
const { port } = await host.listen(); // 端口被占时抛错
await host.stop(); // 先停插件，再关监听和所有连接，最后关日志
```

- 插件的后台半是一个 cordis 插件（`{ name, inject, apply }`），类型是 `HostPlugin`。它声明 `inject: ['remote']`，在 `apply` 里调 `ctx.remote.provide`；插件停掉时，它提供的服务随 cordis 的副作用一起撤掉。
- `apps/host` 不直接碰 cordis（依赖方向不许），装插件、按顺序停都经 `Host`。
- `HostTimers` 只有 `now`、`schedule` 两个方法；不给就用 Node 的。

### `ctx.remote`

`RemoteService` 的接口在 `sdk`（0016），这里是实现：一个名为 `remote` 的 cordis 服务，`provide` 是调用方 fiber 上的副作用。

- **服务表**：按服务名登记契约、实现和可用状态；同名的服务已经有人提供时抛错。刚提供时可用。`setStatus` 按 `serviceStatusSchema` 校验，变了就通知各连接和 `host.status`；服务撤掉以后再调 `setStatus` 抛错。
- **方法**：线上名 `<服务名>.<方法>` → 找方法（找不到回 `NOT_FOUND`）→ 按入参 schema 校验（不合回 `INVALID_INPUT`，说明里写哪个字段不对）→ 服务不可用回 `UNAVAILABLE`（细节带不可用的原因）→ 交给实现 → 按出参 schema 校验 → 回 `res`。实现抛 `RemoteError` 原样回；抛别的、出参不合，回 `INTERNAL`，说明只写「host 内部出错」，异常记进日志。找方法只认契约自己的键，不会摸到 `toString` 这类原型上的名字。
- **话题**：同样先找话题（`NOT_FOUND`）、校验参数（`INVALID_INPUT`）、查可用（`UNAVAILABLE`），出错时回 `sub.closed` 带错误。然后建一个「转发器」再调实现：
  - 开场回来之前 `sink.push` 的事件先攒着；开场回来后先发 `sub.open`，再把攒着的按下面的规则发出去。照引擎 `packages/server/src/server/sync/handler.ts` 的 `createLiveRelay`：先订阅来源、再取开场、按 `seq` 去重只在这里写一次。
  - **`source` 话题**：实现必须给开场的 `position` 和每条事件的位置。事件跟上一条同一个 `epoch` 且 `seq` 不比它大就丢掉；否则发 `sub.event { epoch, prevSeq: 上一条的 seq, seq, data }`。实现拿到的游标就是客户端带来的。
  - **`host` 话题**：host 编号，`epoch` 是 `hostEpoch`，开场 `seq` 是 0，之后每条加一。实现拿到的游标一律是 `undefined`，开场必须是整份；客户端带了游标时 host 按游标写原因（`epoch` 不是这次启动的写 `epoch-changed`，是的写 `cursor-expired`），没带写 `no-cursor`。
  - 开场和每条事件都按话题的 schema 校验；不合、或者 `source` 话题缺位置，这条订阅回 `sub.closed { INTERNAL }` 并撤掉，原因记日志。
  - `sink.reset()`：发 `sub.reset { epoch-changed }`，撤掉这条订阅。
  - 撤掉一条订阅时调实现返回的 `dispose()`，只调一次；还在等开场时被撤，等开场回来后立刻调。撤掉以后实现再 `push` 什么也不做。
- **内置 `host` 服务**：host-core 自己经 `ctx.remote.provide(hostContract, …)` 提供，所以也在服务表里，`welcome.services` 和 `host.status` 里都有 `host: { available: true }`。`status` 话题开场是当前各服务的状态，之后服务表一变（提供、撤掉、`setStatus`）就推一份新的整份。

### 连接

- **地址**：`ws://127.0.0.1:<端口>/ws`，路径照引擎（`websocket-server.ts:1053`）。只监听本机回环。
- **握手**：照引擎 `websocket-server.ts` 的 `handleHello`。连上后 15 秒内要收到 `hello`（引擎 `packages/server/src/server/websocket-server.ts:568`），否则以 4001 断开；`hello` 之前收到别的帧或格式不对，以 4002 断开；先查协议版本（不一致回 `hello.rejected { protocol-mismatch }`，以 4003 断开；只要是带着数字版本号的 `hello` 就先看版本，以后的版本 `hello` 长得不一样也能收到这个回复、提示升级），再查凭据（不对回 `hello.rejected { bad-credential }`，以 4401 断开）。断开码都照引擎（`websocket-server.ts:176`、`:569`～`:572`）。
- **心跳**：收到 `ping` 回 `pong { at }`（`at` 原样带回）。租约照内部引擎 v0.19.1（`a9a803be`）：
  - 握手之后第一次收到 `ping` 时领租约，到期时刻是现在加 45 秒（`websocket-server.ts:3034`～`:3039`）；之后收到任何一帧都续 45 秒，没领过的不续（`websocket-server.ts:2997`，`packages/server/src/server/websocket/physical-socket.ts:12`～`:45` 的 `ApplicationSocketLease`）。没 `ping` 过的连接没有租约，不因心跳断开。
  - 服务每 10 秒查一次，租约到期的连接直接掐断（`physical-socket.ts:7`～`:8` 的两个常量，`websocket-server.ts:1082`～`:1093`）。所以从最后一帧算起，断开发生在 45～55 秒之间。
  - 掐断用 `terminate`，不走关闭握手，客户端看到 1006（`websocket-server.ts:1614`～`:1640` 的 `closePhysicalSocket`）。
- **`welcome` 之后的坏帧**：照引擎，带 `id` 的 `req`、`sub` 分别回 `res { INVALID_INPUT }`、`sub.closed { INVALID_INPUT }`；别的记日志后忽略，不断开（以后加的帧在旧 host 上不会把连接弄断）。
- **订阅 id 重复**：照引擎旧客户端那一路，先撤掉旧的那条再开新的。
- **退订**：撤掉订阅，不回帧。
- **发送和积压**：照内部引擎 v0.19.1（`a9a803be`）的 `ensureOutboundCapacity`（`websocket-server.ts:1589`～`:1601`）。每发一帧之前：
  - 连接已经不是打开状态就不发，这一帧丢掉。
  - 这条连接还没写出去的字节（ws 的 `bufferedAmount`）加上这一帧超过 64 MiB（`physical-socket.ts:1`～`:4` 的 `MAX_PHYSICAL_SOCKET_BUFFERED_BYTES`，判断在 `:89`～`:95`），就不发这一帧，记日志后直接掐断这条连接（`websocket-server.ts:1603`～`:1612` 的 `closeAtOutboundHighWater` 转 `closePhysicalSocket`，用 `terminate`，没有关闭码，客户端看到 1006）。断开后这条连接上的订阅全部撤掉，客户端重连后带游标重订，效果跟按订阅重置一样。
  - 引擎在这里还加上分块发送的排队字节，我们没有分块发送，只看 `bufferedAmount`。
- **服务变成不可用、或者撤掉**：它在各连接上的订阅回 `sub.closed { UNAVAILABLE }` 并撤掉。
- **断线、host 停止**：撤掉这条连接的全部订阅；host 停止时以 1001 关掉每条连接。

### 凭据和身份

- **窗口凭据**：主链路只有这一种，角色 `window`。设了 `OPENATELIER_TEST_CREDENTIAL_FILE`，host 启动时随机生成 32 字节、base64url 编码，写进这个文件（0600），只在内存里留一份；`hello` 带的凭据用定长比较核对。没设时不签任何凭据，所有 `hello` 都回 `bad-credential`。
- **`hostId`**：`host_` 加一个 ULID（26 个 base32 字符），第一次启动时生成，写进 `$OPENATELIER_HOME/host-id`，以后读它。**`hostEpoch`**：每次启动一个新的 ULID。
- **日志**：cordis 自带的 logger 加一个出口，一行一条追加写进 `$OPENATELIER_HOME/logs/host.log`（时间、级别、来源、内容）。插件用 `ctx.logger('名字')` 写的也进这里。不往控制台打。

### 进程入口（`apps/host`）

1. 读 `OPENATELIER_HOME`（不给时是 `~/.openatelier`）、`OPENATELIER_PORT`（必须给，0 到 65535 的整数）、`OPENATELIER_TEST_CREDENTIAL_FILE`；把别的 `OPENATELIER_*` 从环境里删掉。
2. 抢锁 `$OPENATELIER_HOME/host.lock`，照引擎 `packages/server/src/server/pid-lock.ts`：数据目录按 0700 建；锁文件用独占方式新建，内容是 `{ pid, startedAt, port, hostId }`；已有锁且写锁的进程还活着（pid 在，且锁是这次开机之后写的）就是有 host 在跑，在标准输出打一行 `RUNNING {"pid":…,"port":…,"hostId":…}`（还没监听好时 `port`、`hostId` 是 `null`），退出码 0；锁的主人不在了，再读一遍确认没变，删掉旧锁接着抢；释放时只删自己的锁。
3. 建 host-core，装内置插件的后台半（现在是空列表，内部引擎插件以后接在这里），监听，把端口和 `hostId` 写回锁里，打 `READY`。
4. 收到 SIGTERM 或标准输入关闭：`host.stop()`（先停插件，再关监听），释放锁，退出码 0；10 秒没停完，记日志后以退出码 1 直接退出。拉起 host 的一方要给它的标准输入接一根管子，管子断了就说明父进程没了。
5. 启动失败（端口被占、环境变量不对、数据目录写不了）在标准错误打一行原因，退出码 1。

### 测试工具（`@openatelier/testkit/node`）

```ts
const host = await startHostProcess({ entry, home, port, env }); // 都可以不给
host.url; // ws://127.0.0.1:<端口>/ws
host.hostId;
host.credential;
host.home;
host.logFile;
host.child;
host.exited;
host.output(); // 子进程本身、退出时兑现、到现在为止的标准输出和标准错误
await host.stop(); // SIGTERM，等退出，删掉临时目录

const client = await connectProtocolClient(host.url);
await client.hello(host.credential); // 发 hello，等 welcome 或 hello.rejected
client.send(frame); // 原样转成 JSON，也能发坏帧
await client.next(frameOf('sub.event', id)); // 等第一条匹配、还没被拿走的帧
await client.closed; // 断开码和原因
```

- 子进程的环境只带白名单（`PATH`、语言和时区）加上它设的几项：`HOME` 指到临时目录，`OPENATELIER_HOME` 是临时的数据目录，`OPENATELIER_PORT` 默认 0，`OPENATELIER_TEST_CREDENTIAL_FILE` 在临时目录里。所以测试机上的 `OPENATELIER_*`、引擎和 CLI 的变量都进不去，也碰不到真实的用户目录。
- `entry` 默认是 `apps/host/src/main.ts`；测试要多装一个示例插件时，传一个自己的入口文件（照 `main.ts` 的写法多装一个插件）。testkit 不能依赖 `apps/host`，所以入口按仓库里的相对位置找。
- 进程在 `READY` 之前退出时抛 `HostStartError`，带退出码、标准输出和标准错误（第二个 host 打的 `RUNNING` 行在这里）。
- `connectProtocolClient` 用 Node 自带的 WebSocket；host 发来的每一帧都按协议的 schema 校验，不合就让等待失败，所以契约测试顺带验了 host 发出的帧都合协议。

### 为什么这样定、没选的做法

- **契约测试的协议部分两种 host 都跑一遍**：经 testkit 起的真实进程验入口和真实的进程边界；测试进程里直接用 `createHost` 建的能注入时钟、能收到覆盖率（子进程里跑的代码收不到）。用例只写一份，按两种 host 参数化。
- **`apps/host` 加了两个工作区内的开发依赖**（`@openatelier/sdk`、`@openatelier/testkit`，只给测试和示例插件用），锁文件因此多了几行；没有新的第三方包。

- **`OPENATELIER_PORT` 必须给，没有默认端口。** 引擎有默认端口，但我们的端口跟浏览器页面的地址、以后的配对绑在一起，定一个固定值要主人拍板；现在拉起 host 的只有测试工具，以后是 Mac 客户端，都会显式给。
- **积压照引擎按连接封顶、不按订阅。** 设计稿写的是每条订阅最多 1000 个事件或 4 MiB、超了发 `sub.reset { overflow }`；引擎没有这一条，只有每条连接 64 MiB 的兜底断开。照维护者「行为先跟引擎一致」改成引擎的做法：断线后客户端带游标重订，效果等价。`sub.reset` 帧本身还在，实现调 `sink.reset()` 时用。
- **开场之前攒的事件不设上限**：照引擎，取开场只在订阅刚开时发生一次，时间很短。
- **心跳和握手超时照引擎**：设计稿写的是「45 秒没收到任何帧就断开」「5 秒内要 `hello`」；照维护者「行为先跟引擎一致」改成引擎的租约（第一次 `ping` 后才算、每 10 秒查一次）和 15 秒握手超时。

### 这次不做

| 不做的                                                           | 以后哪份需求做                   |
| ---------------------------------------------------------------- | -------------------------------- |
| 配对（`pair` 帧、配对码）、吊销、`hello.rejected` 的另外两种原因 | 配对（第二段，协调人派）         |
| Mac 主进程凭据、`host.sock`、`runtime.json`                      | Mac 客户端拉起 host              |
| 锁的心跳、版本不同时请旧 host 退出                               | Mac 客户端拉起 host              |
| 正式构建里去掉测试凭据的代码（构建检查）                         | Mac 客户端拉起 host（打包时）    |
| Origin 和 Host 头检查                                            | 配对                             |
| 风险检查、`userGestureOnly`、审计、`host.db`                     | 第二个调用者出现时（V2 的 MCP）  |
| `cancel`、`client.update`、`ui.req` 帧                           | 用到它们的需求，由协议负责人加帧 |
| 插件装载机制（从目录装插件、热重载）                             | 插件装载机制                     |
| host 密钥（Ed25519）和由公钥算出的 `hostId`                      | 配对                             |

## 验收记录

| 验收标准                                                               | 怎么验的                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 只打一行 `READY`，日志进 `logs/host.log`                               | `apps/host/src/host-process.test.ts`「起好后标准输出只有一行 READY，标准错误是空的，日志写进数据目录的 logs/host.log」                                                                                                                                                                                                               |
| `hostId` 重启不变、`hostEpoch` 每次换                                  | `apps/host/src/host-process.test.ts`「hostId 存在数据目录里，重启后不变；hostEpoch 每次启动都换」；`packages/host-core/src/identity.test.ts`「hostId」两条                                                                                                                                                                           |
| 第二个 host 打印地址后退出；锁的主人不在了就接过来                     | `apps/host/src/host-process.test.ts`「同一个数据目录已经有 host 在跑：第二个打印它的地址后退出，第一个照常」「锁里的进程已经不在了：新的 host 接过锁照常启动」；`apps/host/src/host-lock.test.ts` 六条                                                                                                                               |
| 端口被占直接报错；端口 0 随机、写进 `READY`                            | `apps/host/src/host-process.test.ts`「端口被占时直接报错退出，不换端口」；每个真实进程的用例都用端口 0，从 `READY` 拿端口连上                                                                                                                                                                                                        |
| SIGTERM、标准输入关闭停干净；10 秒没停完退出码 1                       | `apps/host/src/host-process.test.ts`「收到 SIGTERM：先停插件（订阅随之撤掉）、再关监听和连接、放掉锁，退出码 0」「标准输入关闭（父进程没了）：同样停干净，退出码 0」「插件 10 秒还没停完：记日志后直接退出，退出码 1」                                                                                                               |
| 删掉不用的 `OPENATELIER_*`；默认数据目录                               | `apps/host/src/host-process.test.ts`「继承来的、这次不用的 OPENATELIER_* 被删掉」；`apps/host/src/environment.test.ts` 三条                                                                                                                                                                                                          |
| 15 秒没 `hello` 断开                                                   | `apps/host/src/host-process.test.ts`「连上后 15 秒内不发 hello 就断开」（真实进程、真等 15 秒）；`apps/host/src/heartbeat.test.ts`「连上后 15 秒内没收到 hello 就断开（注入的时钟）」                                                                                                                                                |
| 两种 `hello.rejected`；`welcome` 的内容                                | `apps/host/src/protocol.test.ts`「握手」一组：welcome、bad-credential（4401）、protocol-mismatch（4003，含以后的版本格式不同的 hello）、hello 之前的坏帧（4002）                                                                                                                                                                     |
| `ping` 回 `pong`；心跳租约照引擎                                       | `apps/host/src/protocol.test.ts`「ping 回 pong，at 原样带回」；`apps/host/src/heartbeat.test.ts`「没发过 ping 的连接没有心跳租约，多久不说话都不断开（注入的时钟）」「第一次 ping 之后领 45 秒租约，收到任何帧都续；到期后下一次检查（每 10 秒一次）就断开（注入的时钟）」；`packages/host-core/src/connection/socket-lease.test.ts` |
| 测试凭据 0600，只认这一份；没设时谁都连不上                            | `packages/host-core/src/identity.test.ts`「窗口凭据」两条；`apps/host/src/protocol.test.ts`「凭据不对时回 hello.rejected { bad-credential }」                                                                                                                                                                                        |
| `INVALID_INPUT`、`NOT_FOUND`、`UNAVAILABLE`                            | `apps/host/src/protocol.test.ts`「入参不合 schema 回 INVALID_INPUT」「没有这个方法回 NOT_FOUND，原型上的名字也找不到」「握手之后的坏帧」「服务变成不可用：……」                                                                                                                                                                       |
| `RemoteError` 原样；别的异常和坏出参回 `INTERNAL`、不外送、进日志      | `apps/host/src/protocol.test.ts`「实现抛 RemoteError 时原样回给客户端」「实现抛别的异常、出参不合 schema 时回 INTERNAL，异常文字不外送、记进日志」                                                                                                                                                                                   |
| 开场前的事件按 seq 去重                                                | `apps/host/src/protocol.test.ts`「开场之前推的事件按 seq 去重：只发比开场新的，prevSeq 接得上」；`packages/host-core/src/remote/event-sequencer.test.ts`                                                                                                                                                                             |
| 带游标续订只补缺的；`prevSeq` 连续                                     | `apps/host/src/protocol.test.ts`「没带游标：开场是整份……」「带游标续订只补游标之后的；之后每条的 prevSeq 等于上一条的 seq」                                                                                                                                                                                                          |
| `host` 话题由 host 编号、重订回整份                                    | `apps/host/src/protocol.test.ts`「host 编号的话题：epoch 是 hostEpoch，开场 0、之后每条加一，重订一律回整份」                                                                                                                                                                                                                        |
| 连接积压超过 64 MiB 断开；`sink.reset()` 发 `epoch-changed`            | `apps/host/src/protocol.test.ts`「一条连接没发出去的数据超过 64 MiB：直接断开这条连接、撤掉它的订阅，别的连接照常」（核对了 1006、日志、实现的 `dispose()` 被调）「实现调 sink.reset()：发 sub.reset { epoch-changed }，撤掉这条订阅」                                                                                               |
| 退订、断线、host 停止调 `dispose()`；服务不可用时订阅收到 `sub.closed` | `apps/host/src/protocol.test.ts`「退订和断线都调订阅的 dispose()；退订不回帧」「同一个 id 再订：撤掉旧的、开新的」「服务变成不可用：……」；`apps/host/src/host-process.test.ts`「收到 SIGTERM……」核对日志里订阅撤了在监听关掉之前                                                                                                     |
| `host.status` 推送变化                                                 | `apps/host/src/protocol.test.ts`「服务变成不可用：调用回 UNAVAILABLE、订阅被关掉，host.status 推送变化；恢复后照常」                                                                                                                                                                                                                 |
| testkit 起真实 host 进程                                               | 上面 `apps/host/src/host-process.test.ts` 和 `apps/host/src/protocol.test.ts`（真实进程）的每一条都经 `startHostProcess`；host 发来的每一帧都被 `connectProtocolClient` 按协议的 schema 校验过                                                                                                                                       |
| `pnpm check:merge` 通过                                                | 见下一次提交前的运行（待填）                                                                                                                                                                                                                                                                                                         |
