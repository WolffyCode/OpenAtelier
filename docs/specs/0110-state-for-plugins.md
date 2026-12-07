# 0110 插件状态 `ctx.state`

> **状态：** 进行中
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

- [ ] 1. `defineState({ name, version, schema })`：`schema` 可以是对象、数组或别的 JSON 值；定义时就查名字（小写字母开头，只有小写字母、数字、短横线）、版本（正整数）、默认值（`schema.parse(undefined)` 要成功，并且能原样存成 JSON），不对当场抛错；不是 `defineState` 造的对象认不出来。
- [ ] 2. `get` 同步给出按声明校验过的值：没存过是默认值；存下来的 JSON 坏了、值不合声明、版本跟声明不一样，都是默认值并各记一条日志，读的时候不动文件；改读到的对象不影响存储。
- [ ] 3. host 把一份状态存在 `$OPENATELIER_HOME/state/<插件 id>/<名字>.json`（`{ version, revision, value }`，文件 0600、目录 0700），先写同目录的临时文件再改名；写成功才换掉内存里的值、才通知，写失败旧值还在、不通知；host 停了再起，读得回来。
- [ ] 4. `await update(声明, updater)` 整份换：updater 同步，拿到现在的值、返回新的值；新的值不合声明回 `INVALID_INPUT`，不落盘；host 上同一份状态的写排成一队，每成功一次 `revision` 加一（没存过是 0）；后台半在 host 进程里调，写的也是这一份。
- [ ] 5. 客户端的 `update` 带 `expectedRevision`；对不上时 host 回 `CONFLICT`，客户端取最新的快照重跑 updater 再发，最多重跑 3 次，还冲突把 `CONFLICT` 抛给调用方；两个窗口同时往列表里各加一项，两项都在。
- [ ] 6. `watch` 返回取消的函数；别的窗口改了、后台半在 host 上改了，都通知；调用方的上下文销毁时自动取消。
- [ ] 7. 客户端的 `ctx.state` 跟着本机 host，本地那份按 hostId、插件 id、状态名分开存：连着时以 host 的为准、留一份在本地；断开的期间 `get` 还是上次的值；没连过、也没有这一台的缓存时是默认值；没连上时 `update` 回 `UNAVAILABLE`，不积压离线的写。
- [ ] 8. 归属由框架认，接口上没有插件 id：插件前端半里的调用、页签、设置卡、弹层的模型里的调用按 0109 认到的插件算（`PluginRoster.identityOf`），后台半里的调用按它自己的 fiber 算（插件服务的 `identityOf`）；认不出调用方的回 `PERMISSION_DENIED`。
- [ ] 9. host 在插件该跑时读它的 `shared`、登记 `states`，只有前端半的插件也登记；停用就撤，文件留着，启用后登记得回来；不该跑的插件不读它的 `shared`；后台半失败重起不撤状态；`states` 写坏了记 `invalid-manifest`（`field: 'states'`），插件照装。
- [ ] 10. 协议 `state` 服务只认已装、该跑、声明过的状态：没声明的名字回 `NOT_FOUND`；撤销时这条订阅 reset，再订回 `NOT_FOUND`，重新登记后客户端能重新订上。
- [ ] 11. 示例插件 `alice.demo-backend` 的后台半用 `ctx.state` 记计数：停用再启用、host 停了再起，计数还在（原来放在内存里，一停就没）；只改它的后台半和 `src/shared/`，前端半不动。
- [ ] 12. `docs/plugins.md` 写清配置、状态、模型的 `persisted` 各放什么和 `ctx.state` 的用法，`docs/architecture.md` 写清代码在哪；`state` 登记进 `PLUGIN_SERVICES`（两半都有），插件接口级别不变（还是 1）。

## 设计

这一份动 `protocol`、`sdk`、`host-core`、`client-core` 的公开接口，按[协议变更](../development.md#协议变更)走。

### sdk：声明和接口

- `defineState({ name, version, schema })`、`StateDefinition`、`StateStore`（`ctx.state`）。`ctx.state` 挂在 `Context` 上的声明写在 `registries.ts`；`state` 登记进 `PLUGIN_SERVICES`（两半都有，风险 `safe`）。
- 默认值是 `schema.parse(undefined)`，所以 `schema` 顶层要写 `.default(…)`。`defineState` 定义时查四样：名字、版本、有没有默认值、默认值能不能原样存成 JSON。最后一样是「存下来再按声明读一遍还是它」：`z.date()` 存成字符串、再读就不合声明，这样的不要。不对当场抛错，跟 `defineConfig` 一样。
- 声明放在插件 `src/shared/index.ts`，导出名 `states`（一个数组），两半 import 同一份当键。声明里没有插件 id。
- `get` 每次按声明重新解析存着的那份。读到的对象跟存储是分开的，改它不影响存储，也不用克隆；跟 `ctx.config.get` 一样。
- `update(声明, updater)`：updater 同步，拿到现在的值，返回新的值；新的值先按声明校验（不合回 `INVALID_INPUT`），再过一遍 JSON（值是 `undefined` 的项丢掉）才是存下去的值。updater 可能被重复跑（见下面「客户端」），不能有副作用。
- `watch(声明, listener)`：值或 `revision` 变了就调 `listener`，由调用方再 `get`；返回取消的函数。

### protocol：`state` 服务

核心服务 `state`，只有核心能提供；只追加，协议主版本不动。

| 成员           | 入参 → 出参                                                  | 风险   | 说明                                                                       |
| -------------- | ------------------------------------------------------------ | ------ | -------------------------------------------------------------------------- |
| `get`          | `{ plugin, name }` → `{ value, revision }`                   | `read` | 现在的样子；没存过时 `value` 是默认值、`revision` 是 0                     |
| `update`       | `{ plugin, name, value, expectedRevision }` → `{ revision }` | `safe` | `expectedRevision` 跟现在的不一样回 `CONFLICT`；值不合声明 `INVALID_INPUT` |
| `changes` 话题 | `{ plugin, name }`；开场、增量都是 `{ value, revision }`     | —      | 序号由 host 编；这份状态被谁改了都推一份新的整份                           |

`plugin` 由客户端框架填（见「客户端」），host 查这个插件装着、该跑、声明过这个名字，查不到回 `NOT_FOUND`。「该跑」跟 0109 的配置登记是同一个意思：启用着、清单能装、不是安全模式下的第三方；跟后台半起没起好无关。

状态名的写法（`isStateName`、`stateNameSchema`）放 `protocol`，sdk 的 `defineState` 用同一份：协议不能依赖 sdk。

### host-core：`src/state/`

- **文件**：`$OPENATELIER_HOME/state/<插件 id>/<名字>.json`，内容 `{ version, revision, value }`。`revision` 存在文件里，host 重启不归零：归零的话，重启前留在客户端的旧缓存能带着对得上的 `revision` 盖掉新值。
- **读**：登记时把声明的每一份读进内存，后台半起之前就读好了（`get` 是同步的）。JSON 解析不了、不是这个样子、`version` 跟声明不一样、`value` 不合声明，都记一条日志、用默认值；文件不动，下一次 `update` 整份覆盖。`revision` 读得出来就照用：读不懂的那份文件还在，拿着旧快照来改的要比较不过才对。
- **写**：同一份状态的写排成一队。先写同目录的临时文件（0600）再改名；写成了才换内存里的值、`revision` 加一、通知监听的和 `changes` 的订阅方。写失败（没权限、盘满）错误交给调用方，内存里的值不变，也不通知。
- **后台半里的调用**：按调用方的 fiber 认插件，交给插件服务的 `identityOf`，跟 0109 的 `ctx.config` 是同一个入口，不另造一套；认不出（核心代码、测试里直接装的模块）回 `PERMISSION_DENIED`。后台半的 `update` 里 updater 在队里跑，拿到的一定是现在的值，不用重试。
- **登记**：插件服务在插件该跑时读它的 `shared`，把 `states` 交给状态服务登记，然后才起后台半；停用就撤，文件留着。`states` 不是数组，里面有不是 `defineState` 造的、名字写错或者重复：记 `invalid-manifest`（`field: 'states'`），这一份不登记，插件照装。`shared` 本身读失败沿用 0109 的 `load-failed`。
- **不盯外部的改动**：host 跑着的时候有人手改、删了状态文件，要到下一次写或者重启才生效。

### client-core：`src/state/`

- `StateService`（`ctx.state`）跟着本机 host，用到哪一份就建哪一条、订哪一条，跟 `ConfigService` 一样；每条按「插件 id + 状态名」分，记着声明、存着的值和 `revision`。
- **归属**：按调用方的 fiber 认插件，交给 `WorkbenchRuntime.roster.identityOf`，就是 0109 已经提交的那条路（插件的前端半、页签、设置卡、弹层的模型都认得到），不另造身份表；拿到插件 id 填进协议请求。认不出回 `PERMISSION_DENIED`。
- **本地那份**：平台接口 `StateCache`（`read(hostId, pluginId, name)`、`write(hostId, pluginId, name, 存下来的那份)`），浏览器实现在 `apps/web/src/storage/state-cache.ts`，放 `localStorage`：`get` 要同步读，IndexedDB 只能异步读。键里带 hostId。
- **跟着本机 host**：连上以后以 host 的为准，每收到一份新的就写进缓存；本机 host 的 id 变了（换了数据目录），每一条换成新那一台的缓存、重新订。
- **连上之前**：这次页面里已经知道本机 host 是谁（连上过又断了），`get` 给上次的值；刚打开页面、还不知道是谁，只能给默认值：缓存按 host 分开，不能猜一台去读。
- **`update`**：拿手里的值和 `revision` 跑 updater、校验，带着 `expectedRevision` 发出去。回了 `CONFLICT` 就 `get` 最新的快照换上手里的，重跑 updater 再发，最多重跑 3 次，还冲突把 `CONFLICT` 抛给调用方。成功后直接换上手里的值，返回时 `get` 已经是新值；随后 `changes` 推来的是同一份，按 `revision` 去重。没连上本机 host 回 `UNAVAILABLE`，不攒离线的写。
- **`watch`**：登记是调用方 fiber 上的副作用，调用方的上下文销毁（插件卸掉、模型销毁）时自动退订；返回的函数也能手动退订。
- **订阅被 host 关掉**（`NOT_FOUND`，那边的插件停用了）：先放下；调用方再 `watch`、或者 `update` 成功的时候重新订。

### 示例

`tests/fixtures/plugins/demo-backend/`：`src/shared/index.ts` 导出 `states`，里面一份 `count`（整数，默认 0）；后台半 `inject` 加上 `state`，`increment` 改成 `ctx.state.update(countState, (n) => n + 1)`，话题的开场读 `ctx.state.get(countState)`。前端半归 0112，这里不动。

### 考虑过、没选的

- **给状态做迁移**：状态是这台机器上软件自己记的东西，丢了只是回到默认；版本不一样当读不懂，比带着迁移接口便宜，也不会把坏数据迁过来。
- **离线的写先攒着、连上再发**：攒下的写到了 host 上多半已经过时（「最近打开」在别的窗口改过），还要排序、去重；离线时直接回 `UNAVAILABLE`，调用方自己决定要不要提示。
- **最后写入的盖掉前面的**：两个窗口同时往「最近打开」里加一项会丢一项，所以比较后再写。
- **接口上让插件传插件 id**：归属只能由框架认，接口上就没有这个参数。协议里的 `plugin` 是框架填的，跟服务名的归属是同一个信任模型：只做受信任的插件。
- **host 盯着状态文件**：状态没有「手改了跟着变」的需求，不给每个文件挂一个监听。

### 怎么验证

- `sdk` 的单测：`defineState` 的每一项检查、读不懂的各种情形、updater 返回值的校验。
- `protocol` 的单测：`state` 契约的线上名、入参出参的校验、状态名的写法。
- `host-core` 的单测（临时目录）：文件的位置和权限、原子写、重新建一个读得回来、读不懂的四种情形、排成一队的写和 `revision`、比较不过回 `CONFLICT`、写失败、认不出调用方。
- `client-core` 的单测（假 host 按帧脚本）：连上之前读缓存、按 host 分开、跟着本机 host、`UNAVAILABLE`、冲突后重算、重跑 3 次还冲突、两边的更新都留得住、`watch` 的取消和自动取消、认不出调用方。
- `apps/host` 的契约测试（真实 host 进程）：`demo-backend` 的计数停用再启用、host 停了再起还在；两个客户端经 `changes` 同步；没声明的名字 `NOT_FOUND`。

## 已定的默认

设计（第 3.6 节和设计负责人的答复）没写到、按推荐定下的：

| 默认                                                                                  | 理由                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 「最多 3 次」是冲突之后重跑 updater 的次数：第一次发出不算，最多发 4 次               | 设计的原文是「取最新的重跑 updater，最多 3 次」                                                                                                                                                                                                        |
| `revision` 存在文件里，没存过是 0                                                     | 见「host-core」一节：重启后不归零                                                                                                                                                                                                                      |
| 状态文件不盯外部的改动，不支持软链接                                                  | 是软件自己记的文件，没有手改、同步的需求                                                                                                                                                                                                               |
| 默认值要能原样存成 JSON，`defineState` 定义时就查                                     | 定义时能发现的不留到运行时                                                                                                                                                                                                                             |
| `get` 每次按声明重新解析                                                              | 读到的对象跟存储分开，不用克隆；跟 `ctx.config.get` 一样                                                                                                                                                                                               |
| `watch` 是调用方 fiber 上的副作用                                                     | 跟登记一样：插件卸掉、模型销毁时自动退订，插件不用自己清理                                                                                                                                                                                             |
| `states` 写坏了记 `invalid-manifest`（`field: 'states'`），插件照装                   | 跟 0109 的 `config` 写坏了一样：只坏这一份                                                                                                                                                                                                             |
| 刚打开页面、还不知道本机 host 是谁时 `get` 给默认值                                   | 缓存按 host 分开，不能猜一台去读                                                                                                                                                                                                                       |
| `state` 在 `PLUGIN_SERVICES` 里的风险是 `safe`，插件接口级别不变（1）                 | 改的只是插件自己的数据；第 1 级在第一次送 beta 时冻结（设计第 3.9 节）                                                                                                                                                                                 |
| 示例只改 `demo-backend` 的后台半和 `src/shared/`                                      | 前端半归 0112                                                                                                                                                                                                                                          |
| 页面级的「两个窗口同步」不在这一份里做，用 host 契约测试和 client-core 的浏览器单测验 | 客户端的 `ctx.state` 只认得出插件的调用，页面级用例得有一个用它的前端半；`demo-backend` 的前端卡归 0112，另加示例插件要动 `apps/web` 的依赖和锁文件。host 侧的「重开还在」由 0112 的计数卡端到端带出来，客户端 `ctx.state` 的等第 ③ 步目录树换过来时验 |
| 本分支只跑相关单测、单条端到端和 `pnpm check:quick`                                   | 合并和其余检查由集成方跑                                                                                                                                                                                                                               |

## 验收记录

| 验收标准 | 怎么验的           |
| -------- | ------------------ |
| 1～12    | 待实现后逐条填写。 |
