# 0110 插件状态 `ctx.state`

> **状态：** 已完成
> **分支：** `feat/state-for-plugins`

## 背景

插件要记「最近打开的文件夹」「上次停在哪」这类东西：软件自己经常写、只在这台机器上有意义、用户不用看也不用改。现在没有地方放：

- 配置（`ctx.config`）是给用户看、能手改、可能跟着仓库同步的设置，不该让软件频繁地往里写。
- 模型的 `persisted` 存在客户端本地，host 上没有，后台半用不上，两个窗口也各是一份。

本需求给插件一份状态存储 `ctx.state`：按声明读写，存在 host 上，重开还在，别的窗口改了也通知；归哪个插件由框架从调用方认，插件不自报。依据是插件机制设计第 3.6 节（`ctx.state` 的草稿、补的两点和实现口径）。

## 用户场景

1. 目录树卡把最近打开的文件夹（最多 5 个）记进状态：关掉窗口、重启 host、再打开，还在。
2. 两个窗口同时各加一个文件夹：两个都留得住，两个窗口都看到对方加的那个。
3. 还没连上本机 host：先用上次留在本地的值，没留过就是默认值；换一台 host，读到的是那一台的。
4. 状态文件坏了，或者插件升级后声明的版本变了：插件照常用默认值运行，日志里写明为什么读不懂。

## 验收标准

- [x] 1. `defineState({ name, version, schema })`：`schema` 可以是对象、数组或别的 JSON 值；定义时就查名字（小写字母开头，只有小写字母、数字、短横线）、版本（正整数）、默认值（顶层写了 `.default(…)`，并且能原样存成 JSON），不对当场抛错；不是 `defineState` 造的对象认不出来。
- [x] 2. `get` 同步给出按声明校验过的值：没存过是默认值；存下来的 JSON 坏了、值不合声明、版本跟声明不一样，都是默认值并各记一条日志，读的时候不动文件；值没变时每次是同一个冻结的对象。
- [x] 3. host 把一份状态存在 `$OPENATELIER_HOME/state/<插件 id>/<名字>.json`（`{ version, revision, value }`，文件 0600、目录 0700），先写同目录的临时文件再改名；写成功才换掉内存里的值、才通知，写失败旧值还在、不通知；host 停了再起，读得回来。
- [x] 4. `await update(声明, updater)` 整份换：updater 同步，拿到现在的值、返回新的值；新的值先过一遍 JSON 再按声明校验，不合回 `INVALID_INPUT`，不落盘；host 上同一份状态的写排成一队，每成功一次 `revision` 加一（没存过是 0）；后台半在 host 进程里调，写的也是这一份。
- [x] 5. 客户端的 `update` 带 `expectedRevision`，它只来自这次连接里 host 给的快照（手里没有就先 `get` 一次）；对不上时 host 回 `CONFLICT`，客户端取最新的重跑 updater 再发，最多重跑 3 次，还冲突把 `CONFLICT` 抛给调用方；两个窗口同时往列表里各加一项，两项都在。
- [x] 6. `watch` 返回取消的函数；别的窗口改了、后台半在 host 上改了，都通知；调用方的上下文销毁时自动取消，两条取消的路都能调多次。
- [x] 7. 客户端的 `ctx.state` 跟着本机 host。本地那份按 hostId、插件 id、状态名分开存，只存值和声明的版本，另外记着上次跟着的本机 host：刚打开页面按上次那台给值，没记过就是默认值；连着时以 host 的为准、留一份在本地；断开的期间 `get` 还是上次的值；没连上时 `update` 回 `UNAVAILABLE`，不积压离线的写。
- [x] 8. 归属由框架认，接口上没有插件 id：插件前端半里的调用、页签、设置卡、弹层的模型里的调用按 0109 认到的插件算（`PluginRoster.identityOf`），后台半里的调用按它自己的 fiber 算（插件服务的 `identityOf`）；认不出调用方的回 `PERMISSION_DENIED`。
- [x] 9. host 在插件该跑时读它的 `shared`、登记 `states`，然后才起后台半；只有前端半的插件也登记；停用就撤，文件留着，启用后读得回来；不该跑的插件不读它的 `shared`；后台半失败重起不撤状态；`states` 不是数组、里面有不是 `defineState` 造的、名字重复，记 `invalid-manifest`（`field: 'states'`），整份不登记，插件照装；声明在定义时就抛错的算 `shared` 加载失败（`load-failed`）。
- [x] 10. 协议 `state` 服务只认已装、该跑、声明过的状态，只有核心能提供：没声明的名字回 `NOT_FOUND`；撤销时这条订阅 reset，停用期间再订回 `NOT_FOUND`，重新登记后能重新订上；值超过 1 MiB 回 `INVALID_INPUT`。
- [x] 11. 示例插件 `alice.demo-backend` 的后台半用 `ctx.state` 记计数：停用再启用、host 停了再起，计数还在；只改它的后台半和 `src/shared/`，前端半不动。
- [x] 12. `docs/plugins.md` 写清配置、状态、模型的 `persisted` 各放什么和 `ctx.state` 的用法，`docs/architecture.md` 写清代码在哪；`state` 登记进 `PLUGIN_SERVICES`（两半都有，风险 `safe`），插件接口级别不变（还是 1）。

## 设计

这一份动 `protocol`、`sdk`、`host-core`、`client-core` 的公开接口，按[协议变更](../development.md#协议变更)走。

### sdk：声明和接口

- `defineState({ name, version, schema })`、`StateDefinition`、`StateStore`（`ctx.state`）。`ctx.state` 挂在 `Context` 上的声明写在 `registries.ts`；`state` 登记进 `PLUGIN_SERVICES`（两半都有，风险 `safe`）。
- 默认值是 `schema` 顶层 `.default(…)` 写的那个值按声明过一遍之后的样子。`defineState` 定义时查四样：名字（写法，以及最长 200 个字符——它就是 host 上的文件名，写盘时的临时文件名还要长 46 个字符）、版本、有没有默认值、默认值能不能原样存成 JSON。最后一样是「存下来再按声明读一遍，存下来的还是原来那样」：`z.date()` 这种存成字符串、再读就不合声明的不要。不对当场抛错，跟 `defineConfig` 一样。造出来的声明是冻结的：造好以后不能把名字改成能跑出目录的样子。
- 声明放在插件 `src/shared/index.ts`，导出名 `states`（一个数组），两半 import 同一份当键。声明里没有插件 id；`isStatesDeclaration` 查这个导出写得对不对（数组、都是 `defineState` 造的、名字不重复）。
- 读值、校验新值的纯函数 host 和客户端共用一份：`readStoredState`（host 读文件里的那份）、`readStateValue`（收 host 的快照）、`parseStateValue`（校验 updater 交回的新值）。
- `get` 值没变时每次返回同一个冻结的对象：声明自己带一个读取器，同一份 JSON 只解析、冻结一次（React 的 `useSyncExternalStore` 要求快照的引用不变，每次给新对象会无限重画）。冻结以后调用方改不动它，整份换只能走 `update`。客户端收下 host 的快照时，值的文字没变就留着手里的那一份对象、只换 revision，`get` 给的还是同一个对象。
- `update(声明, updater)`：updater 同步，拿到现在的值，返回新的值。新的值**先过一遍 JSON**（`undefined` 的项丢掉；循环、BigInt 过不了），**再**按声明校验，最后量大小。发出去、存下来的都是过完 JSON 的原值，不是 schema 解析出来的东西。updater 可能被重复跑（见「客户端」），不能有副作用。
- `watch(声明, listener)`：值变了就调 `listener`，由调用方再 `get`；返回取消的函数。

### protocol：`state` 服务

核心服务 `state`，只有核心能提供；只追加，协议主版本不动。

| 成员           | 入参 → 出参                                                  | 风险   | 说明                                                                         |
| -------------- | ------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------- |
| `get`          | `{ plugin, name }` → `{ value, revision }`                   | `read` | 现在的样子；没存过时 `value` 是默认值、`revision` 是 0                       |
| `update`       | `{ plugin, name, value, expectedRevision }` → `{ revision }` | `safe` | `expectedRevision` 跟现在的不一样回 `CONFLICT`；值不合声明回 `INVALID_INPUT` |
| `changes` 话题 | `{ plugin, name }`；开场、增量都是 `{ value, revision }`     | —      | 序号由 host 编；这份状态被谁改了都推一份新的整份                             |

- `plugin` 由客户端框架填（见「客户端」），host 查这个插件装着、该跑、声明过这个名字，查不到回 `NOT_FOUND`。「该跑」跟 0109 的配置登记是同一个意思：启用着、清单能装、不是安全模式下的第三方；跟后台半起没起好无关。
- 值的大小上限归协议管：`STATE_VALUE_MAX_BYTES`（1,048,576 字节）和量法 `stateValueBytes`（值的 JSON 文本按 UTF-8 算，不包文件外面那层）。`update` 的入参 schema 用它做检查，客户端发出前就拦下；host 上后台半的 `update` 调同一个函数。只在写的时候查，读文件不查。
- 状态名的写法（`isStateName`、`stateNameSchema`）和长度上限（`STATE_NAME_MAX_LENGTH`，200 个字符）放 `protocol`，sdk 的 `defineState` 和 host 登记时都用同一份：协议不能依赖 sdk。

### host-core：`src/state/`

- **文件**：`$OPENATELIER_HOME/state/<插件 id>/<名字>.json`，内容 `{ version, revision, value }`。`revision` 存在文件里，host 重启不归零。
- **读**：登记时把声明的每一份读进内存，后台半起之前就读好了（`get` 是同步的）。读不了、不是合法的 JSON、不是这个样子（`revision` 不是非负整数也算）、`version` 跟声明不一样、`value` 不合声明，都记一条日志、用默认值；文件不动，下一次 `update` 整份覆盖。`revision` 读得出来就照用：读不懂的那份文件还在，拿着旧快照来改的要比较不过才对。没存过不算错、不记日志、不建文件。
- **写**：同一份状态的写排成一队。先写同目录的临时文件（0600）再改名；所在的目录（`state/`、`state/<插件 id>/`）没有就建（0700），但不连更上级一起建——数据目录要是没了，不替用户又建出来一个（跟配置文件一样）。写成了才换内存里的值、`revision` 加一、通知监听的和 `changes` 的订阅方；一个监听抛错只记日志，不让它把这一次改动报成失败，后面的监听照常收到。写失败的错误交给调用方（系统错误翻成协议的错误码，没权限是 `PERMISSION_DENIED`），内存里的值不变，也不通知。
- **后台半里的调用**：按调用方的 fiber 认插件，交给插件服务的 `identityOf`——跟 0109 的 `ctx.config` 是同一个入口，构造时必须传，没有默认放行；认不出（核心代码、测试里直接装的模块）回 `PERMISSION_DENIED`。后台半的 `update` 里 updater 在队里跑，拿到的一定是现在的值，不用重试。调用方拿来的声明必须是登记的那一份（同一个对象，或者版本和规则都一样，`isSameState`）：同名但版本或规则不同的另一份回 `NOT_FOUND`，不然会读按调用方的、写按登记的。
- **登记**：0109 里管插件 `shared/` 的那个类（原来的 `PluginConfig`）改成 `PluginShared`，一次读 `shared`、两样各管各的：`config` 交给配置服务，`states` 交给状态服务；登记完了才起后台半。停用就撤，文件留着。登记这个边界上再查一遍插件 id 和状态名的写法（它们会拼进文件路径），不合的拒绝、不建目录、不写文件。`states` 写坏了记 `invalid-manifest`（`field: 'states'`），这一份不登记，插件照装。`shared` 本身读不出来（import 抛错，`defineConfig`、`defineState` 在定义时就抛错都算）记 `load-failed`（`field: 'shared'`），两样都谈不上登记。
- **重新加载**：只重来登记失败的那一样，登记好了的不撤——0109 定的是「重新加载不撤分类」，撤了订阅方会被重置一次；`shared` 读出来了、只是某一样登记不上的，不再读第二遍（Node 的 `import` 有缓存，重读拿到的是同一个模块）。`shared` 本身读不出来的才再读一次。
- **协议那头的 `changes`**：先找条目再听撤销。没登记的带着 `NOT_FOUND` 关掉，不在撤销监听里留下东西。
- **不盯外部的改动**：host 跑着的时候有人手改、删了状态文件，要到下一次写或者重启才生效。

### client-core：`src/state/`

- `StateService`（`ctx.state`）跟着本机 host，用到哪一份就建哪一条、订哪一条，跟 `ConfigService` 一样；每条按「插件 id + 状态名」分，记着声明、存着的 JSON 和 revision。构造时必须传身份表：页面入口先建一张 `PluginRoster`，同时交给工作台、配置服务和它（0109 的接法）。
- **归属**：按调用方的 fiber 认插件，交给 `PluginRoster.identityOf`，就是 0109 已经做的那条路（插件的前端半、页签、设置卡、弹层的模型都认得到），不另造身份表；拿到插件 id 填进协议请求。认不出回 `PERMISSION_DENIED`。同一个状态名在一个插件里只能有一份声明：拿来版本或规则不同的另一份回 `NOT_FOUND`（`isSameState`，跟 host 同一个判断）；内容相同、只是不是同一个对象的（比如热重载以后）照常用。
- **本地那份**：平台接口 `StateCache`——`lastHostId()`、`setLastHostId(hostId)` 记上次跟着的本机 host，`read(位置)`、`write(位置, 那份)` 按位置存（位置是 hostId、插件 id、状态名）。留下的只有 `{ version, value }`，**不存 revision**。浏览器实现在 `apps/web/src/storage/state-cache.ts`，放 `localStorage`：`get` 要同步读，IndexedDB 只能异步读。
- **跟着本机 host**：连上以后以 host 的为准，值跟留着的不一样才写缓存；本机 host 的 id 变了（换了数据目录），每一条换成新那一台留在缓存里的值、重新订。连接不在线（断开、等着重连、正在连）时手里的 revision 丢掉、值留着给 `get` 用：那是上一条连接给的，不能拿到下一条连接去比。
- **刚打开页面**：还不知道本机 host 是谁，`get` 按 `lastHostId()` 那台留下的值给；没有记录（第一次打开）、或者那台没留过这一份，就是默认值——缓存按 host 分开，不能猜一台去读。收到 `welcome` 知道是谁了：跟上次的同一台就照常等话题开场；换了一台，手上的值换成那台的缓存，跟刚才给出去的不一样就通知。
- **`update`**：本机连接不在线时当场回 `UNAVAILABLE`，不让连接层把请求攒到重连以后（离线的写不积压）。`expectedRevision` 只来自现在这条连接里 host 给的快照（开场、增量，或者 `get` 的回答）。手里还没有——话题没开场，或者断线重连以后新开场还没到——就先 `get` 一次。拿手里的值跑 updater、校验，带着 `expectedRevision` 发出去。回了 `CONFLICT` 就 `get` 最新的换上手里的，重跑 updater 再发，最多重跑 3 次（请求最多 4 次），还冲突抛一个 `CONFLICT`。host 给的快照一律认，不跟手里的比 revision：host 那边的文件被删过、重新从 0 数的时候，手里的 revision 反而更大；同一条连接上的帧是有序的，先收到的变化不会比后来的回答新。成功后直接换上手里的值，返回时 `get` 已经是新值。
- **`watch`**：值变了才调 `listener`（revision 变了不算，插件看不到它）。登记是调用方 fiber 上的副作用，调用方的上下文销毁（插件卸掉、模型销毁）时自动退订；返回的函数也能手动退订。一个监听抛错只记日志，不影响写的结果，别的监听照常收到。
- **订阅被 host 关掉**（`NOT_FOUND`，那边的插件停用了）：把这条订阅连同连接层里的登记一起撤掉——不然重连时连接层会把被拒过的再订一遍，越攒越多。之后调用方再 `watch`、或者 `update` 的时候重新订。

### 示例

`tests/fixtures/plugins/demo-backend/`：`src/shared/index.ts` 导出 `states`，里面一份 `count`（非负整数，默认 0）；后台半 `inject` 加上 `state`，`increment` 改成 `ctx.state.update(countState, (count) => count + 1)`，话题的开场读 `ctx.state.get`，`watch` 这份状态、变了就推给订阅方。原来数放在内存里，插件一停就没；现在停用再启用、host 重启都还在。前端半归 0112，这里不动。

`apps/host/src/plugins.test.ts` 里「停用……启用回来又起好」原来断言启用后计数回到 1：行为是有意变的，改成停用前记下数、启用后读到的还是它、加一接着往上。

### 考虑过、没选的

- **给状态做迁移**：状态是这台机器上软件自己记的东西，丢了只是回到默认；版本不一样当读不懂，比带着迁移接口便宜，也不会把坏数据迁过来。
- **离线的写先攒着、连上再发**：攒下的写到了 host 上多半已经过时（「最近打开」在别的窗口改过），还要排序、去重；离线时直接回 `UNAVAILABLE`，调用方自己决定要不要提示。
- **最后写入的盖掉前面的**：两个窗口同时往「最近打开」里加一项会丢一项，所以比较后再写。
- **缓存里也留 revision**：重启前留下的旧缓存能带着对得上的 revision 盖掉新值；缓存只留值，revision 每次连接现拿。
- **接口上让插件传插件 id**：归属只能由框架认，接口上就没有这个参数。协议里的 `plugin` 是框架填的，跟服务名的归属是同一个信任模型：只做受信任的插件。
- **host 盯着状态文件**：状态没有「手改了跟着变」的需求，不给每个文件挂一个监听。
- **`get` 每次重新解析**：每次给新对象会让 React 无限重画；改成声明自己记着上一次读的那份 JSON，没换就不重复解析。

## 已定的默认

设计（第 3.6 节和设计负责人的答复）没写到、按推荐定下的，以及实现时跟设计原话不一样的地方：

| 默认                                                                                                    | 理由                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 「最多 3 次」是冲突之后重跑 updater 的次数：第一次发出不算，最多发 4 次                                 | 设计的原文是「取最新的重跑 updater，最多 3 次」                                                                                                                                                                                                        |
| `revision` 存在文件里，没存过是 0；读不懂的文件 revision 读得出来就照用                                 | 见「host-core」一节                                                                                                                                                                                                                                    |
| 状态文件不盯外部的改动，不支持软链接                                                                    | 是软件自己记的文件，没有手改、同步的需求                                                                                                                                                                                                               |
| 默认值要能原样存成 JSON，`defineState` 定义时就查；版本还必须是正整数                                   | 定义时能发现的不留到运行时。设计列的是三样，多查的这一样防的是版本写错了自己写的状态自己读不回来                                                                                                                                                       |
| 默认值是顶层 `.default(…)` 的值**按声明过一遍之后**的样子                                               | zod 遇到 `undefined` 直接给 `.default(…)` 里写的那个值、不过规则；写 `.default({})` 的这时才补上里面的默认值                                                                                                                                           |
| `get` 值没变返回同一个引用，变了才解析一次并深冻结                                                      | React 的快照要求引用不变                                                                                                                                                                                                                               |
| `watch` 是调用方 fiber 上的副作用。host 上值或 revision 变了都通知；客户端只在值变了时通知              | 插件看不到 revision，客户端通知了也只是再 `get` 到同一个对象                                                                                                                                                                                           |
| `states` 写坏了记 `invalid-manifest`（`field: 'states'`），整份不登记；声明在定义时抛错记 `load-failed` | 跟 0109 的 `config` 一样：只坏这一份，插件照装                                                                                                                                                                                                         |
| 值最大 1 MiB（值的 JSON 文本按 UTF-8 算），只在写的时候查                                               | 状态是软件自己记的小东西，不是放文件内容的地方                                                                                                                                                                                                         |
| `StateCache` 的读写收一个「位置」（host、插件、状态名），不是三个参数                                   | 仓库的 lint 限参数最多 3 个；意思一样                                                                                                                                                                                                                  |
| 重跑 3 次还冲突，抛一个新的 `CONFLICT`，不带 host 原来那句                                              | 调用方只分得清错误码；原因写进消息                                                                                                                                                                                                                     |
| 客户端不跟手里的比 revision，host 给的快照一律认                                                        | host 那边的文件被删过、重新从 0 数时手里的 revision 反而大，攥着不放就再也认不下 host 的快照；同一条连接上的帧有序，不需要防「回答比变化旧」                                                                                                           |
| 0109 管插件 `shared/` 的类改名 `PluginShared`，一并登记 `states`                                        | `shared` 只读一次，两样声明跟同一个周期；另起一个类要把 `shared` 读两遍                                                                                                                                                                                |
| 页面级的「两个窗口同步」不在这一份里做，用 host 契约测试和 client-core 的浏览器单测验                   | 客户端的 `ctx.state` 只认得出插件的调用，页面级用例得有一个用它的前端半；`demo-backend` 的前端卡归 0112，另加示例插件要动 `apps/web` 的依赖和锁文件。host 侧的「重开还在」由 0112 的计数卡端到端带出来，客户端 `ctx.state` 的等第 ③ 步目录树换过来时验 |
| `state` 在 `PLUGIN_SERVICES` 里的风险是 `safe`，插件接口级别不变（1）                                   | 改的只是插件自己的数据；第 1 级在第一次送 beta 时冻结（设计第 3.9 节）                                                                                                                                                                                 |
| testkit 的 `TestServices` 加一项 `state`                                                                | 插件作者单测用 `ctx.state` 的模型时得能给它一个假的                                                                                                                                                                                                    |
| 示例只改 `demo-backend` 的后台半和 `src/shared/`                                                        | 前端半归 0112                                                                                                                                                                                                                                          |
| 重新加载只重来登记失败的那一样，登记好了的不撤；`shared` 本身读不出来的才再读一次                       | 0109 定的是「重新加载不撤分类」，撤了订阅方会被重置一次；Node 的 `import` 有缓存，全量重来修不好任何东西                                                                                                                                               |
| `shared` 本身读不出来记 `load-failed`、`field: 'shared'`（0109 原来写的是 `config`）                    | 这个模块现在装着两样声明，不只是配置；界面只按错误码查字典，不受影响                                                                                                                                                                                   |
| 造出来的声明是冻结的；状态名最长 200 个字符；host 登记时在边界上再查一遍插件 id 和状态名                | 它们会拼进文件路径，是唯一的一道防线；写盘时临时文件名比正式文件名长 46 个字符                                                                                                                                                                         |
| 调用方拿来的声明不是登记的那一份（版本或规则不同）回 `NOT_FOUND`；内容相同的另一个对象照常用            | 不然读按调用方的、写按登记的；热重载以后同一个 `shared/` 模块会给出新的对象                                                                                                                                                                            |
| 客户端不在线（断开、正在重连）时 `update` 当场回 `UNAVAILABLE`，不让连接层攒到重连以后                  | 设计定的是离线的写不积压；用例核过「正在连」的时候也是当场回                                                                                                                                                                                           |
| 断开一次就丢掉手里的 revision，重连以后先向 host 要现在的样子                                           | 验收第 5 条：`expectedRevision` 只来自现在这条连接；上一条连接的 revision 可能已经被别的窗口用过了                                                                                                                                                     |
| 监听抛错只记日志，不影响写的结果                                                                        | 通知发生在写盘之后，不能让一次写成的改动报成失败，调用方重试会重复加                                                                                                                                                                                   |
| 状态文件所在的目录不连更上级一起建                                                                      | 跟 0109 的配置文件一样：数据目录没了，不替用户又建出来一个                                                                                                                                                                                             |
| 不做：`createHost` 里抽出来的 `provideCoreServices`、页面入口 `startHosts` 交出去却没人用的 `state`     | 前者是因为 `createHost` 超过 lint 的 60 行，挑了最自成一块的那段抽出去；后者是 lint 的 `no-new` 不许只为副作用 `new`，跟同一个函数里 `conversations` 的写法一样。都能改，但要动 0109 也在动的装配代码，这次不动                                        |
| 不做：`StateFileRead` / `STATE_FILES` 跟配置的 `ConfigFileRead` / `CONFIG_FILES` 结构重复               | 审核的意见是留到后面合成一处。建目录的函数这次已经提成 `fs/ensure-private-directory.ts`                                                                                                                                                                |
| 不做：testkit 里内存版的假 `ctx.state`                                                                  | 按方案 A；`TestServices.state` 已经能让插件作者自己塞一个假的                                                                                                                                                                                          |
| 已知：状态文件写盘不做 fsync                                                                            | 跟 0109 的配置写盘一样；断电时可能回到上一次写之前的样子                                                                                                                                                                                               |
| 本分支只跑定向单测、定向端到端和各项静态检查；快检只在审核修复之前的代码上跑过一次                      | 修复之后按协调方的决定不再跑快检，合并时由 `pnpm check:merge` 做最终验证                                                                                                                                                                               |

## 验收记录

单测和 host 契约测试都是在分支上用 `pnpm exec vitest run` 单跑过的；host 契约测试起的是真实的 host 进程。表里引用的每一条都是对着真跑出来的 JSON 报告逐条核过的（按「文件 + 用例名」比对；带省略号的是完整用例名的前缀）。

**快检**：12 项静态检查全过；单测 3621 条里 3620 条过，1 条超时——`apps/host/src/protocol.test.ts`「host 协议（真实进程） › 订阅 › 一条连接没发出去的数据超过 64 MiB：直接断开这条连接、撤掉它的订阅，别的连接照常」。它是已知的负载型偶发（0108、0111、0112 的分支上都撞过），测的是连接层的积压上限，这份需求没碰那条路径；在本分支上单独跑 4 次都通过（那个文件单跑不到 1 秒）。快检只在严格审核之前的代码上跑过这一次；审核意见改完以后按协调方的决定不再跑，合并时由 `pnpm check:merge` 做最终验证。

**严格审核之后**（Opus 第一轮：2 个阻塞、6 个重要问题，已逐条改掉）：在含 0108、0109、0111、0112 的 `alpha` 之上，`pnpm typecheck` 0 错；定向单测 node 7 个文件 133 条、浏览器 22 个文件 280 条全过（含 0111 的模型单测、示例后台的前端半），没有跳过的；Chromium 端到端 `tests/e2e/plugin-link/halves-link.spec.ts` 4 条、`tests/e2e/settings/plugins-tab.spec.ts` 11 条、`tests/e2e/canvas-shell/plugins.spec.ts` 2 条全过；`pnpm check:plugins`、`pnpm check:engine-name` 通过。

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | `packages/sdk/src/state.test.ts`「声明一份状态」一组（9 条：名字的写法和长度、版本、默认值、存不成 JSON 的默认值都在定义时抛错；「声明一份状态 › 造出来的声明是冻结的：名字、版本、规则都改不动（状态名就是 host 上的文件名）」「声明一份状态 › 名字太长也不要：写盘时临时文件名比正式文件名还长一截」「声明一份状态 › 只有 defineState 给的才是声明；states 要是数组、里面都是声明、名字不重复」）；`packages/protocol/src/state.test.ts`「状态名 › 小写字母开头，只有小写字母、数字和短横线」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2        | `packages/sdk/src/state.test.ts`「读存下来的那份 › 没存过：默认值、revision 是 0，不算错、不记日志」「读存下来的那份 › 读得懂：value 按声明解析、冻结，json 是存着的原样，revision 照文件里的」，五种读不懂的各一条，「读存下来的那份 › parseStateJson：同一份 JSON 每次读出来是同一个冻结的对象，换了 JSON 才是新的」。host 上读文件：`packages/host-core/src/state/host-state.test.ts`「读写 › 没存过：默认值、revision 是 0，不建文件、不记日志；第一次写成功就是第 1 次」、六种读不懂的文件（「读写 › 版本跟声明不一样：用默认值、revision 当 6，文件不动，下一次写从它往上加」这类）、「读写 › 文件读不了（没权限）：也当读不懂，用默认值、revision 当 0、记日志」「读写 › 值没变时 get 每次给同一个冻结的对象；变了才是新的」。客户端的 `get` 引用稳：`packages/client-core/src/state/state-service.test.ts`「连上以后 › 值没变时 get 每次是同一个对象：开场跟缓存一样不换；变化先到、自己的回答后到也只换一次」「连上以后 › 回答比变化先到（反过来的顺序）：也只通知一次，get 的引用也只换一次」 |
| 3        | `packages/host-core/src/state/state-files.test.ts`（5 条：目录 0700、文件 0600、不留临时文件、整份换；「写是先写同目录的临时文件、再改名：每写一次文件换一个 inode」；「所在的目录没有就建（0700），但不连更上级一起建：数据目录没了不替用户建出来」）；`host-state.test.ts`「读写 › 登记时读文件；update 整份换、revision 加一；撤销后再登记（像 host 重启）读得回」「读写 › 写不了（没权限）：错误交给调用方，内存里的值不变、不通知」；`apps/host/src/state.test.ts`「插件状态（真实 host 进程） › demo-backend 的计数记在 state/<插件 id>/<状态名>.json：加一次，文件的 revision 加一、值跟着变」「host 停了，用同一个数据目录再起：计数还在，revision 接着往上加」（真实进程）                                                                                                                                                                                                                                                                                                                     |
| 4        | `packages/sdk/src/state.test.ts`「校验要写进去的新值」一组（5 条：先过 JSON 再校验、存不成 JSON、不合声明、太大都是 `INVALID_INPUT`）；`host-state.test.ts`「读写 › updater 交回的值不合声明：INVALID_INPUT，不落盘、不通知、revision 不动」「读写 › 同一个状态的写排成一队：一起发来的几次改动按先后都留得住」「协议服务 › 监听抛错不影响写的结果：调用方拿到成功、文件已换、别的订阅方照常收到，错误记进日志」；`packages/host-core/src/plugins/plugin-service.test.ts`「插件状态登记（0110） › 后台半起之前状态就读好了：改了落在 state/<插件 id>/<状态名>.json；停用撤掉登记、文件留着，启用读回来」（后台半经 `ctx.state.update` 落盘）                                                                                                                                                                                                                                                                                                                                                            |
| 5        | `state-service.test.ts`「连上以后 › 冲突后取最新的重算：最多重跑 3 次（请求最多发 4 次），还冲突把 CONFLICT 抛给调用方」「连上以后 › 手里还没有 host 给的 revision 就先 get 一次；expectedRevision 只用 host 给的，缓存里带着的 revision 不算」「断线重连 › 重连以后 expectedRevision 只来自新连接：新开场没到就先 get 一次」「断线重连 › 本机 host 撤掉又登记回来（比如换了地址）：新开场没到就 update，也先 get 一次」「连上以后 › 两个窗口同时往列表里各加一项：一项都不丢，两边都看到对方加的；后台半改了也一样」（真加载器、真身份表、按帧脚本的假 host，先推变化、后回请求，顺序跟真 host 一样）；`host-state.test.ts`「协议服务 › update 带 expectedRevision：对不上回 CONFLICT、什么都不写；对得上就写、回新的 revision」；`apps/host/src/state.test.ts`「插件状态（真实 host 进程） › update 带 expectedRevision：对不上 CONFLICT、什么都不写；值不合声明或者太大 INVALID_INPUT；对得上就写」（真实进程）                                                                                      |
| 6        | `host-state.test.ts`「watch」一组（2 条）；`state-service.test.ts`「watch」一组（3 条：手动取消、调用方的 fiber 撤了自动取消、被 host 关掉后重新订上、重连后只剩当前一条）；`plugin-service.test.ts`「插件状态登记（0110） › 后台半停了以后不再通知它：watch 跟着调用方的 fiber 撤」；别的窗口、后台半改了的通知在 `state-service.test.ts`「连上以后 › 两个窗口同时往列表里各加一项：一项都不丢，两边都看到对方加的；后台半改了也一样」里；监听抛错只记日志：`state-service.test.ts`「连上以后 › 监听抛错不影响写的结果：update 照常成功，别的监听照常收到，错误记进日志」                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 7        | `state-service.test.ts`「连上之前」一组（3 条）、「连上以后 › 以 host 的为准、留一份在本地（不带 revision）；开场跟缓存一样不通知、不重写，不一样才替换、通知」「连上以后 › host 那边重新从第 0 次数起（文件被删过）：以 host 的为准，不攥着手里更大的 revision」「按 host 分 › 断开的期间 get 还是上次的值，update 回 UNAVAILABLE」「断线重连 › 断开的期间、正在重连的时候 update：马上回 UNAVAILABLE，一个请求都不发」「按 host 分 › 本机 host 换了一台：手上的值换成那台留在缓存里的并通知，之后以新的为准；两台的缓存互不相干」「按 host 分 › 后一台先登记、前一台才撤掉（中间没有空档）：直接跟到后一台，原来那条订阅退掉」；`apps/web/src/storage/state-cache.test.ts`（3 条，Chromium 和 WebKit 各跑一遍：按 host、插件、状态名分开存，记着上次的本机 host，坏了、不让存都不抛错）。不留 revision 这一点由客户端 `state-service.test.ts`「连上以后 › 以 host 的为准、留一份在本地（不带 revision）；开场跟缓存一样不通知、不重写，不一样才替换、通知」那条守着                                   |
| 8        | host：`host-state.test.ts`「认调用方」一组（3 条），`plugin-service.test.ts`「插件状态登记（0110） › 没声明的名字 NOT_FOUND；认不出调用方的（核心代码）PERMISSION_DENIED」（含子 fiber）；客户端：`state-service.test.ts`「认调用方 › 认不出调用方的（核心代码）PERMISSION_DENIED；插件 apply 里、页签的模型里的调用认得出」「声明」一组（2 条）；模型认到插件名下那条路是 0109 的 `packages/client-core/src/plugins/model-ownership.test.ts`「模型归属（0109） › 页签、设置卡、弹层在 create 内已经属于登记它的插件，子 fiber 沿用该归属」                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 9        | `plugin-service.test.ts`「插件状态登记（0110）」一组（15 条）：起后台半之前就读好、停用撤登记文件留着启用读回、三种写坏的 `states`、「插件状态登记（0110） › 声明在定义时就抛错（名字不合写法）：算 shared 加载失败，记 load-failed，插件照装」（`field: shared`）、没导出 `states` 不报、后台半失败和重新加载期间一直登记着且 `shared` 不重复加载、停用、安全模式、不兼容的插件不登记；重新加载：「插件状态登记（0110） › 重新加载只重来失败的那一样：config 写坏、states 正常，状态不被撤、shared 不重读」「插件状态登记（0110） › 重新加载只重来失败的那一样：states 写坏、config 正常，配置分类不被撤」「插件状态登记（0110） › shared 本身读不出来的重新加载：再读一次，还是读不出就还记着诊断，两样都没登记」；同一个文件里 0109 的「插件配置登记（0109） › 停用 的插件不加载 shared」等四条走的是同一条路；`host-state.test.ts`「登记和撤销」一组（4 条，含「登记和撤销 › 登记时再查一遍插件 id 和状态名：写法不对的拒绝，不建目录、不写文件」）                                                 |
| 10       | `packages/protocol/src/state.test.ts`（8 条：「状态名」2 条、「state 服务」4 条、「值的大小上限」2 条：线上名、风险、入参出参、值的大小上限）；`host-state.test.ts`「协议服务」一组（6 条，含「协议服务 › changes 订一个没登记的状态被拒：不在撤销监听里留下东西」「协议服务 › changes：开场是整份，之后每次被改推一份新的整份；撤销时 reset」）；`apps/host/src/state.test.ts`「插件状态（真实 host 进程） › welcome 的服务表里有核心服务 state」「插件状态（真实 host 进程） › 没声明的名字、没装的插件：NOT_FOUND」「插件状态（真实 host 进程） › 停用：订阅 reset、状态读不到，文件留着；启用回来读回上次的值，能重新订上」；只有核心能提供：`plugin-service.test.ts`「服务名归属 › 插件只能提供自己 id 下的；冒用别人的、核心的、没写进出厂清单的短名都被拒，记 service-not-owned」里的 `alice.vault`                                                                                                                                                                                              |
| 11       | `apps/host/src/state.test.ts`「插件状态（真实 host 进程） › demo-backend 的计数记在 state/<插件 id>/<状态名>.json：加一次，文件的 revision 加一、值跟着变」「插件状态（真实 host 进程） › 停用：订阅 reset、状态读不到，文件留着；启用回来读回上次的值，能重新订上」「host 停了，用同一个数据目录再起：计数还在，revision 接着往上加」（真实 host 进程，停掉再起）；`apps/host/src/plugins.test.ts`「插件机制（真实 host 进程） › 停用：installed 推变化、服务撤掉；启用回来又起好；系统插件不能停用」里停用前记下计数、启用后读到的还是它、加一接着往上。只改了它的 `src/host/`、`src/shared/` 和 README                                                                                                                                                                                                                                                                                                                                                                                               |
| 12       | `docs/plugins.md` 的『插件自己的状态』一节和『能注册到哪些位置』表里的一行；`docs/architecture.md` 的『插件状态』一节；`packages/sdk/src/plugin-api.ts` 的 `PLUGIN_SERVICES.state`；`pnpm typecheck`、`pnpm check:plugins`、`pnpm check:engine-name` 和快检里的 12 项静态检查全过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### 测试自己会不会红

把要测的行为逐个拿掉再跑（在最终提交上、拿掉、跑完把文件原样写回去并核对跟 HEAD 一致），下面每一条都让点名的测试变红，一共 39 个变异：

| 拿掉的行为                                               | 变红的测试                                                                                                                                                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| host 不比较 `expectedRevision`                           | `host-state.test.ts`「协议服务 › update 带 expectedRevision……」；`apps/host/src/state.test.ts`「插件状态（真实 host 进程） › update 带 expectedRevision……」                                                                                |
| 客户端不重跑 / 只重跑 2 次                               | `state-service.test.ts`「连上以后 › 冲突后取最新的重算……」                                                                                                                                                                                 |
| 客户端不先 `get`                                         | `state-service.test.ts`「连上以后 › 手里还没有 host 给的 revision 就先 get 一次……」「断线重连 › 重连以后 expectedRevision 只来自新连接……」                                                                                                 |
| 客户端建条目、换 host 时不读缓存                         | `state-service.test.ts`「连上之前 › 给上次那台本机 host 留在缓存里的值……」「连上以后 › 以 host 的为准……」「连上以后 › 手里还没有 host 给的 revision……」「连上以后 › 值没变时 get 每次是同一个对象……」「按 host 分 › 本机 host 换了一台……」 |
| 断开时不丢 revision；撤掉本机 host 时不丢 revision       | `state-service.test.ts`「断线重连 › 重连以后 expectedRevision 只来自新连接……」；「断线重连 › 本机 host 撤掉又登记回来……」                                                                                                                  |
| 客户端被拒时不关连接层的登记                             | `state-service.test.ts`「watch › 连续被拒再 watch 后断线重连，只剩当前一条 changes 订阅」                                                                                                                                                  |
| 换台时不关旧订阅（句柄没清，就不会重新订）               | `state-service.test.ts`「按 host 分 › 后一台先登记、前一台才撤掉……」                                                                                                                                                                       |
| 换 host 时不换缓存 / 开场一样也通知                      | `state-service.test.ts`「按 host 分 › 本机 host 换了一台……」；「连上以后 › 以 host 的为准……」等 7 条                                                                                                                                       |
| host、客户端认不出调用方也放行；客户端不在线也能 update  | `host-state.test.ts`「认调用方」两条；`state-service.test.ts`「认调用方 › 认不出调用方的（核心代码）……」；`state-service.test.ts`「断线重连 › 断开的期间、正在重连的时候 update：马上回 UNAVAILABLE，一个请求都不发」                      |
| host 写之前就换掉内存里的值                              | `host-state.test.ts`「读写 › 写不了（没权限）……」                                                                                                                                                                                          |
| host、客户端监听抛错不隔离                               | `host-state.test.ts`「协议服务 › 监听抛错不影响写的结果……」；`state-service.test.ts`「连上以后 › 监听抛错不影响写的结果……」                                                                                                                |
| 值没变也换掉手里的对象                                   | `state-service.test.ts`「连上以后 › 值没变时 get 每次是同一个对象……」「连上以后 › 回答比变化先到……」                                                                                                                                       |
| host、客户端不核对是不是同一份声明                       | `host-state.test.ts`「认调用方 › 同一个状态名拿来另一份声明……」；`state-service.test.ts`「声明 › 同一个状态名拿来另一份声明……」                                                                                                            |
| host `changes` 被拒时留下撤销监听                        | `host-state.test.ts`「协议服务 › changes 订一个没登记的状态被拒：不在撤销监听里留下东西」                                                                                                                                                  |
| host 不登记 `states`                                     | `plugin-service.test.ts`「插件状态登记（0110）」里的 9 条                                                                                                                                                                                  |
| 重新加载先撤再全量重来                                   | `plugin-service.test.ts`「插件状态登记（0110） › 重新加载只重来失败的那一样……」两条、0109 的「插件配置登记（0109） › 后台半失败和重新加载期间配置一直可读，shared 不重复加载」和 0110 的同名一条                                           |
| `shared` 读失败后重新加载不再重读                        | `plugin-service.test.ts`「插件状态登记（0110） › shared 本身读不出来的重新加载：再读一次……」                                                                                                                                               |
| `shared` 读不出来的诊断又写回 `field: config`            | `plugin-service.test.ts`「插件配置登记（0109） › shared 加载失败只记诊断；后台半失败、重起不清掉配置诊断」「插件状态登记（0110） › 声明在定义时就抛错……」「插件状态登记（0110） › shared 本身读不出来的重新加载……」                        |
| 不写临时文件，直接往原文件里写                           | `packages/host-core/src/state/state-files.test.ts`「写是先写同目录的临时文件、再改名：每写一次文件换一个 inode」                                                                                                                           |
| 建目录又连上级一起建                                     | `packages/host-core/src/state/state-files.test.ts`「所在的目录没有就建（0700），但不连更上级一起建……」                                                                                                                                     |
| 不比存下来的版本                                         | `packages/sdk/src/state.test.ts`「读存下来的那份 › 版本是 1、声明的是 2……」；`host-state.test.ts`「读写 › 版本跟声明不一样……」                                                                                                             |
| 不查默认值存不存得成 JSON / `states` 允许重名            | `packages/sdk/src/state.test.ts`「声明一份状态 › 默认值存不成 JSON……」「声明一份状态 › 只有 defineState 给的才是声明……」；`plugin-service.test.ts`「插件状态登记（0110） › states 名字重复……」                                             |
| 声明不冻结；协议不限状态名的长度；`defineState` 不查长度 | `packages/sdk/src/state.test.ts`「声明一份状态 › 造出来的声明是冻结的……」「声明一份状态 › 名字太长也不要……」；`packages/protocol/src/state.test.ts`「状态名 › 小写字母开头，只有小写字母、数字和短横线」                                   |
| host 登记时不再查插件 id 和状态名                        | `host-state.test.ts`「登记和撤销 › 登记时再查一遍插件 id 和状态名……」                                                                                                                                                                      |
| `readStoredState` 不看读取器成没成                       | `packages/sdk/src/state.test.ts`「读存下来的那份 › 值不合声明：用默认值、revision 照文件里的」                                                                                                                                             |
