# 0250 插件机制骨架：注册和触发

> **状态：** 进行中
> **分支：** `feat/skeleton-activation`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版的插件「先注册、后触发」（《插件机制代码架构设计》第 3、4 节，《插件机制实现方案》块 E 的 K5，维护者 2026-12-10 确认方案）：装上、启动时只读产物清单，把组件、卡片种类等登记进壳子，代码不跑；等画布要画它的页签、有人查它插的口子、页面要它的后台部分时才 import、`apply`。系统插件的后台部分照旧启动就跑。这一版插件第一次真跑时先记「试用中」，撑过 90 秒才转正；host 崩在试用中，下次启动换回上一版（系统插件）或停用（官方、个人插件）。

现在（需求 0242 合进来以后）还是「收到注册表就全起」：页面的 `PageLoader` 一收到本机 host 的注册表就逐个取前端部分、`apply`（`packages/client-core/src/plugins/page-loader.ts` 的 `reconcile`），host 的 `PluginService` 启动时把每个后台部分都起起来（`packages/host-core/src/plugins/plugin-service.ts` 的 `reconcile`）；`installed.json` 的状态机（需求 0239）写好了，可除了启动时整理插件仓，没人往里记「试用中」「转正」「起不来」；`reportPageStart`、`activate` 一个只记日志、一个回「这一版还没有」（`plugins-remote.ts`）；host 收到 SIGTERM 先停插件，没有「先删 `trial`」这一步（`apps/host/src/run-host.ts` 的 `stopWhenAsked`）。

这份把注册、触发、试用接上。服务中介、扩展点的登记表（门面、`ctx.services`、`ctx.extensions`）是 K6，画布上的各种占位是 K7，装、更新、启用停用是 K9。

## 用户场景

1. 演示卡 v1 放进插件仓（K9 之前测试里直接经 `PluginStore` 放，不走「装」）：宫格里马上多一格「演示卡」，它的代码一行没跑；不建卡、直接退出再打开，它还是「已登记」，没被当成起不来（验收 5）。
2. 画布上要画一张演示卡（新建、打开画布时它就在、打开请求开出它）：页面触发演示卡，按地址取前端部分、`apply`，组件挂上，页签画出来；同一时刻几张卡要它，只取一次、只起一次。
3. 前端部分触发时插件有后台部分：页面先请 host 把后台部分带起来，有了结果再起前端部分；host 上它只有一份，几个窗口同时请也只起一次。
4. 演示服务（系统插件）的后台部分在 host 启动时就起；官方、个人插件的后台部分不再启动全起。
5. 演示服务更新到「import 时就让 host 退出」的那一版：host 先在 `installed.json` 记下「试用中」再 import，进程退出；主进程重新拉起 host，它看到留下的「试用中」，判这一版起不来，换回上一版并提示（验收 17）。
6. 退出软件时，host 先把所有「试用中」删掉写好，再停插件；哪个插件停不下来拖到 10 秒强退，下次启动也不会被误判成崩在试用中。
7. 断网时窗口取不到某个插件的前端部分：只在这个窗口里没起来，不报给 host、不把这个插件停掉；重连后再触发再取。

## 验收标准

- [ ] A1：**注册不跑代码**。host 启动读插件仓，注册表里有装着、启用的插件；页面的 `PluginTable` 收到本机 host 的注册表，把每个插件产物清单里的组件、卡片种类登记成「已声明」（卡片种类表、宫格看得到；页签知道组件归谁、该触发谁）。这时 host 没 import 它的 `host.js`，页面没取它的 `page.js`。注册表里没了、换了版本或代数的，撤掉旧的登记。〔服务〕demo v1 经 `PluginStore` 放进插件仓。
- [ ] A2：**`component:` 触发前端**。画布要画的页签的组件已声明、没挂上时触发 `component:<组件 id>`：`PageLoader` 按 `pluginFilesBase` 取 `page.js`、`apply`，插件登记的组件挂上，页签按现在的「组件来了就重起页签」画出来；从宫格新建一张只声明了组件的卡照样建得出来。同一个插件同时只触发一次：两个页签同时要，只 import 一次、`apply` 一次。起好经 `reportPageStart` 报 `started`；这一版只有前端部分、没转正的，host 记转正（状态机第 5 条）。
- [ ] A3：**`activate` 带起后台**。前端部分触发时，插件有后台部分就调 `activate({ hostId, id })`，host 触发它的后台部分；几个窗口同时调只起一份，已经在跑的直接回。这一版没转正的，先写 `trial`（第 2 条）再 import；满 90 秒、这一代还在跑，记转正（第 4 条）；已转正的不写 `trial`（第 3 条）。
- [ ] A4：**`startup`**：系统插件的后台部分在 host 启动时起（`activation` 含 `startup`）；官方、个人插件的后台部分 host 启动时不起，等 `activate` 或 `extension:` 触发。
- [ ] A5：**`extension:` 触发**：两侧的触发器收 `extension:<口子>`，触发往这个口子里插了条目的插件（那一侧的部分）。谁在什么时候发这个条件（扩展点登记表被查）是 K6；这份用单测直接调触发器验。
- [ ] A6：**排队、超时、失败次数**：正在启动时来的触发都等同一个结果；前端部分取文件以外的部分（import 求值、`apply`）10 秒没完、后台部分 import 加 `apply` 30 秒没完算一次失败；后台部分连着失败 3 次（中间照现在的退避 1 秒、2 秒重起）、前端部分失败一次就算起不来，走状态机第 6 条：系统插件有上一版就换回、记跳过的版本、删坏版本目录、起上一版，没有就记 `fallback.now = 'none'`；官方、个人插件停用（原因「有问题」）、注册表撤掉它。
- [ ] A7：**取文件失败只在这个窗口**：取不到 `page.js`（断网、连接断了、host 回 404）不报 `reportPageStart`、不停用插件，这个窗口记「取不到」，下次触发（重连后）再取；import 求值出错、`apply` 抛错或超时才报 `failed`。
- [ ] A8：**验收 5**：demo v1 放进插件仓后不触发，host 正常退出再起、被 `kill -9` 再起，都还是已登记：`installed.json` 没有 `trial`、没被停用、没有提示。〔服务〕
- [ ] A9：**验收 17**：K13a 的「import 时就让 host 退出」那一版演示服务放成当前版、上一版是能起的一版：host 起来触发它，`installed.json` 先有 `trial` 再 import，host 以退出码 1 退出；再起 host，`trial` 被判成 `crashed-during-trial`：当前版换回上一版、`skipped` 是坏版本、坏版本目录删了、`fallback` 记下，上一版起来了。〔服务〕
- [ ] A10：**正常退出先删 `trial` 再停插件**：host 收到 SIGTERM（或标准输入关了），`installed.json` 里的 `trial` 先删干净、写好，再停插件；有个插件停的时候卡住、拖到 10 秒强退，`trial` 也已经删了，下次启动不判它起不来。〔服务〕
- [ ] A11：**`ctx.app` 换成新形状**（需求 0238「旧东西由谁删」表归 K5 的两行）：两侧 `ctx.app` 是 `{ version, channel, pluginApi, keyboardPlatform }`，`pluginApi` 是这一侧的 `PluginApiRange`；旧的 `AppInfo.api`、`AppInfo.paths` 删掉，后台部分另有 `ctx.paths = { privateWorkspaces }`。`PLUGIN_SERVICES`、`PluginSide` 的 `'client'` 删净。附 grep 命令和输出。
- [ ] A12：现有测试照过：测试构建的夹具（`test-cards`、`demo-backend`）也走注册、触发；`apps/host` 用 `demo-backend` 后台部分的测试先 `activate` 再用。不为第 1 版插件留任何兼容（主人 2026-12-11 定：它们由 0251 删掉，机制做完后按新实现重做）。

## 设计

### 跟方案、0238 的出入（主对话 2026-12-11 都同意）

1. **ctx 还是插件自己那个隔离的 cordis 上下文，新成员一个个挂上去**。设计第 4.4 节「一个插件一个 fiber、`isolate('self')`、按 `inject` 跑 `apply`」照旧；0238 第 5 条冻结的两侧 ctx 是插件看到的**类型**，运行时就是这个上下文：K5 在上面挂 `app`（新形状）、后台部分的 `paths`，`self`、`components`、`cardTypes` 本来就在；K6 挂 `services`、`extensions`，K14 挂后台部分的 `secrets`（前端部分读它的中文报错由 K14 在 `PageLoader` 挂 `self` 那一处加）。第 2 版的入口不导出 `inject`：这一侧的 ctx 成员在 `apply` 之前都已挂好，不用等；cordis 对没提供的成员一读就抛（「cannot get property "services" without inject」，2026-12-11 本机实测），所以 demo 在 K6 之前读 `ctx.services` 当场抛、算起不来，不会无声地等。现有夹具（`test-cards`、`demo-backend`，导出 `inject`、用 `ctx.remote`、`ctx.state`）照旧能跑，K6 落 `services` 时把它们改成新写法、删掉「入口自己导出 `inject`」这条读法（0238 表加一行「K5 留、K6 删」）。
   - 没选：另拼一个严格的普通对象当 ctx（像打包的记录器那样）。那样夹具现在就得改成新写法，可 `demo-backend` 的后台部分要 `ctx.remote.provide`、`ctx.state`，没有 K6 的服务中介改不了；名单只减不加，又不能把用它的测试藏起来。只能在加载器里留两条起法（K5 加、K6 删），比上面多一份要扔的代码。
2. **页签上的触发由 K5 接一句，占位还是 K7**。方案把「组件没跑时触发、画正在启动」整个记在 K7（`runtime/tab-content.ts`）。可 K5 一改成按需起，画布上就没人触发了，K5 到 K7 之间软件里一张插件卡都打不开、端到端大片挂。所以 K5 在 `WorkbenchRuntime` 起页签、`SettingsContents` 起设置卡找不到组件的那两处（`workbench-runtime.ts:565`、`settings-contents.ts:67`）各加一句：组件已声明、没挂上就触发，照现在的「组件没登记」状态等着，组件一挂上走现有的 `handleComponentsChange` 重起页签；从宫格新建卡（`requireCardType`）改成认「已声明」。这是真的触发路径，K7 在它上面加占位。「正在启动」「取不到，重连后重试」「有问题」这些占位、宫格从注册来的样子都留给 K7。
3. **A9（验收 17）的「上一版」用一个 `apply` 什么都不做的覆盖**。demo 照新 ctx 写，K6 之前演示服务 v1 一 `apply` 就抛（没有 `ctx.extensions`），换回 v1 以后它又起不来、又走一遍第 6 条（没有上一版了，`fallback.now = 'none'`），测不出「换回上一版、起来了」。所以这份的测试拿 0243 的 `packPluginFixture` 加一份测试里的覆盖（后台入口换成空的 `apply`）打「上一版」，崩的那一版照用 `CRASH_ON_IMPORT`；K6 合进来以后把覆盖去掉、改回真 v1（主对话已写进实现方案 K6 验收）。同理 A2、A3 的「起得好」用 `demo-backend` 夹具验（它只用 K5 有的成员和旧的 `ctx.remote`），demo 的建卡跑通照 0242 定的挪在 K6。
   - 没选：等 K6 再验 17。K5 的试用、换回是这份的核心，送审时就该能跑。

### 跟方案的另外两处小出入（主对话 2026-12-11 同意）

- `PluginStore` 加 `apply(event)`（方案第 1.1 节的方法表里有，0239 没做）：读 → `nextInstalled` → 原子写 → 盘上的副作用 → 回要编排去做的起停，排成一队；K9 装、更新、退回也走它。
- `plugin-roster.ts` 并进 `PluginTable`（方案第 1.2 节）：组件归谁静态登记时就知道，运行时的「哪个 fiber 是哪个插件」也由它记；`PluginRoster` 这个类删掉。

### 页面这一侧（`packages/client-core/src/plugins/`）

| 类                                      | 文件                | 做什么                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PluginTable` 新（并进 `PluginRoster`） | `plugin-table.ts`   | 跟着本机 host 的注册表（`hosts.local().plugins`，开场是 `welcome.plugins`、之后是 `registry` 话题，0242 已接好）和测试构建的夹具表。每个有前端部分的插件：组件、卡片种类登记成已声明（`declare`），触发条件进 `PageActivator` 的表；撤掉、换版本或代数时撤掉旧的登记、停掉在跑的那一代。`ownerOf(componentId)`；运行时按 fiber 认插件（原 roster 的 `attach`、`identityOf`、`note`、`adopt`） |
| `PageActivator` 新                      | `page-activator.ts` | 「条件 → 插件」表；`trigger(condition)`：同一个插件只起一次，进行中的触发共用同一个结果；有后台部分的同时调 `activate`；10 秒超时；`whenActive(id)`                                                                                                                                                                                                                                           |
| `PageLoader` 改                         | `page-loader.ts`    | 只在触发时 `load(entry)`：先取 `page.js`（取不到 = 「取不到」，只记在这个窗口），再 import、建 fiber、按这一侧的 ctx 成员注入、`apply`；结果报 `reportPageStart`；`unload(id)`。不再自己订注册表                                                                                                                                                                                              |

组件表、卡片种类表（`packages/client-core/src/registries/`）：`declare(owner, entry)` 收产物清单的静态条目；组件 `get` 只回挂上的，`isDeclared` / `ownerOf` 回声明了的；卡片种类全部来自声明（设计第 3.2 节：卡片种类没有「触发后才有的」），插件运行时 `ctx.cardTypes.register` 只核在不在声明里。插件运行时 `ctx.components.register` 就是「挂上」，不在声明里的照 0242 的规矩拒、记诊断。

### host 这一侧（`packages/host-core/src/plugins/`）

| 类                                                             | 文件                             | 做什么                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HostRegistrar` 新                                             | `registration/host-registrar.ts` | 按产物清单登记 host 侧的东西：import `shared.js` 登记配置分类和状态（现在的 `PluginShared`），把后台部分的触发条件交给 `HostActivator`。K6 在这里加服务门面、口子、条目                                                                                                                                                                                                     |
| `HostActivator` 新                                             | `activation/host-activator.ts`   | `startup`、`extension:`、`activate`（页面要）三种条件；同一个插件只起一次；30 秒超时、连着失败 3 次；没转正的先记 `trial-started` 再交 `HostLoader`；90 秒后这一代还在跑记 `trial-passed`；起不来记 `failed`，按状态机回的副作用起停（系统插件换回上一版、自定义插件停用）；`reportPageStart` 的 `started` / `failed` 记第 5、6 条；`stopAll()`：先记 `host-stopping`，再停 |
| `HostLoader` 改（原 `PluginService` 装载那半、`host-half.ts`） | `loader/host-loader.ts`          | 从版本目录 import `host.js?gen=<代数>`、建 fiber、按这一侧的 ctx 成员注入、`apply`，按退避重起；`load`、`unload`                                                                                                                                                                                                                                                            |
| `PluginService` 改                                             | `plugin-service.ts`              | 剩组装和对外：注册表、`registeredFiles`、`identityOf`、仓库插件换代；起停交给 `HostActivator`                                                                                                                                                                                                                                                                               |
| `PluginStore.apply` 加                                         | `store/plugin-store.ts`          | 见上                                                                                                                                                                                                                                                                                                                                                                        |

`installed.json` 只记插件仓里的插件；仓库插件不进 `installed.json`（设计第 12 节），触发照样走，试用、转正、起不来只记日志。

**启动的顺序**（接在 0242 的 `preparePluginStore` 后面）：`store.apply(host-starting)`（第 8 条：留下的 `trial` 判起不来，换回或停用）→ 读候选 → `HostRegistrar` 登记 → `HostActivator` 起 `startup` 的。

**退出的顺序**（`run-host.ts` 的 `shutDown` 照旧先停 host-core）：`HostActivator.stopAll()` 先 `store.apply(host-stopping)` 写好，再倒着停插件。10 秒强退的计时不变。

### 两侧的 ctx 成员

| 成员                      | 前端部分                                                                           | 后台部分                       | 由谁 |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------ | ---- |
| `self`                    | `{ id, version }`，读 `dataDir` 抛                                                 | `{ id, version, dataDir }`     | 现有 |
| `app`                     | `{ version, channel, pluginApi: PLUGIN_API_LEVELS.page 的范围, keyboardPlatform }` | 同上，`pluginApi` 是 `host` 的 | K5   |
| `components`、`cardTypes` | 有                                                                                 | —                              | 现有 |
| `paths`                   | —                                                                                  | `{ privateWorkspaces }`        | K5   |
| `services`、`extensions`  | 有                                                                                 | 有                             | K6   |
| `secrets`                 | 读就抛                                                                             | `secretStore.apiFor(id)`       | K14  |

### 跟 K14、K15 的接口点

| 接口点                                    | K5 给什么                                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| K14 ①：后台 ctx 的 `secrets`              | `HostLoader` 起后台部分时在插件的隔离上下文上 `provide`，id 是候选的 id（插件仓或仓库插件给的），插件不能自报；K14 在 `HostLoader` 收的构造参数里加 `SecretStore`，在挂 `self`、`paths` 那一处加一行                                             |
| K14 ②：前端 ctx 读 `secrets` 抛错         | 前端部分的 ctx 是 cordis 上下文，没提供的成员一读就抛 cordis 的「cannot get property … without inject」。要「前端部分没有 ctx.secrets」这句话，K14 在 `PageLoader` 挂 `self` 那一处给 `secrets` 挂一个读就抛的值（跟 `self.dataDir` 同一个写法） |
| K14 ③：`paths`                            | K5 把 `paths` 从 `ctx.app` 整个拿掉，后台部分另给 `ctx.paths = { privateWorkspaces }`，没有 `secrets`；K14 只删剩下的（`protocol/src/config.ts` 的注释、`host.ts` 里给 `secureSecretsDirectory` 用的那个路径改由 `SecretStore` 管）              |
| K14 ④：卸载、移除的数据位置               | 不碰；`createCoreServices` 的 `dataLocators` 照 0242，K14 加 `secretStore.filesOf`                                                                                                                                                               |
| K15：`welcome.plugins` 改必填、帧改协议 2 | K5 不碰帧和握手；`PageActivator` 只读本机 host 的 `hosts.local().plugins`（K15 已改必填，还没连上本机 host 时是空表）                                                                                                                            |
| K15：服务改全名、`ServiceStatus` 新形状   | K5 不碰；正在启动时门面报 `starting` 是 K6                                                                                                                                                                                                       |

K15（0245）先合进长期分支（0135a956），K5 已变基上去。K5 不靠新握手。

### 0238「旧东西由谁删」表这份动的行

- `PLUGIN_API_LEVEL` 那一行的「K5 换 `AppInfo`」：做，打勾。
- `PLUGIN_SERVICES`、`PluginSide` 的 `'client'`：做，删净。
- 加一行：「入口自己导出 `inject`（第 1 版写法，夹具还在用）｜ host-core `loader/host-loader.ts`、client-core `page-loader.ts` ｜ 第 2 版入口只导出 `apply`，ctx 成员起之前挂好 ｜ K5 留、K6 换夹具时删」。

## 已定的默认

| 默认                                                                                                                                                                                                                                                                                                | 理由                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 前端部分「取不到」怎么分：先 `fetch` 一次 `page.js`，失败算取不到；取到了再 `import()`，这时出错算起不来                                                                                                                                                                                            | `import()` 取不到和求值出错抛的都是普通错误，按报错文字分不可靠；本机同源再取一次很便宜                                                                                                                                                                        |
| 后台部分的 30 秒只算 import 加 `apply`；夹具按旧写法 `inject` 了还没有的服务时照现在算「在等服务」，不计时                                                                                                                                                                                          | 第 2 版入口不导出 `inject`，等服务只发生在旧夹具上                                                                                                                                                                                                             |
| 后台部分失败照现在退避重起（1 秒、2 秒），连着 3 次才算起不来；前端部分失败一次就算。**host 起来、页面 `activate` 都只等这一次的结果，不等退避重起**：重起在后台照常进行，起好了再从那一刻计 90 秒                                                                                                  | 设计第 4.3 节「后台部分连着失败 3 次，或者前端部分装不进页面、`apply` 抛错」；Mac mini `test:desktop` 实测：等满三次（1 秒 + 2 秒）会让每次启动慢 3 秒（K6 之前开发入口的演示服务一 `apply` 就抛），本机开发 host 到 READY 4.2 秒，改成只等这一次后回到 1.1 秒 |
| 起不来的官方、个人插件停用后从注册表撤掉，页面上它的组件、卡片种类跟着撤                                                                                                                                                                                                                            | 状态机第 6 条 `isEnabled = false`；注册表只放装着、启用的                                                                                                                                                                                                      |
| 测试构建编进页面的夹具（`PageLoader` 的 `builtIn`）也先声明、等触发                                                                                                                                                                                                                                 | 跟注册表里的同一条起法（0242 出入第 10 条），不另留「一开始就起」                                                                                                                                                                                              |
| `activate` 等后台部分有了结果（起好或起不来）才回；有后台部分的插件，页面等 `activate` 回了再起前端部分（起不来、请不到也照样起前端部分）；后台的 30 秒不算进前端的 10 秒                                                                                                                           | 设计第 4.2 节「前端部分一般要跟自己的后台部分说话」：K6 的门面之前，旧写法的卡一起来就订后台的话题，后台还没起时订不上（端到端计数卡实测）；前端 10 秒只算 import 和 `apply`                                                                                   |
| **过渡做法**：前端部分触发时，请每一台连着、注册表里有这个插件后台部分的 host 带起来（不只本机 host）；前端部分的登记照旧只来自本机 host。多主机下会多起（只在 A 上开卡，B 上的后台部分也被叫醒），**K7 页签带上 `hostId` 以后收窄成只叫页签所在的那台**（主对话 2026-12-11 定，已写进实现方案 K7） | K5 时页签还没有 `hostId`（K7 才加），认不出卡对着哪台；设计第 18 节：别的 host 只提供后台部分、不往页面登记，页签可以对着别的 host（端到端的计数卡就是），它的后台部分也得有人叫醒                                                                             |
| `activate`、`reportPageStart` 的 `allow: []` 运行时按调用方拦归 K6 的门面；K5 只认版本和代数（不是现在登记着的这一版这一代的报告、请求不理）                                                                                                                                                        | 页面插件跟页面内核在同一个 realm，绕过门面直接调得到；按 allow 拦是 K6 门面的活（0250 一审建议 e）                                                                                                                                                             |
| 卡片种类以声明为准：插件运行时登记同一种，宫格照旧用声明那份                                                                                                                                                                                                                                        | 宫格在插件跑前跑后一样，插件运行时改不了标题、颜色、指向的组件（0250 一审建议 b）                                                                                                                                                                              |
| `config/plugins.json` 的停用名单照旧（系统插件停不了、安全模式只挡个人插件）                                                                                                                                                                                                                        | 启用、停用换成 `installed.json` 的 `isEnabled` 是 K9（`setEnabled`）                                                                                                                                                                                           |
| 外壳要组件经插件表转给触发器：`PluginTable.requestComponent(componentId)` 回有没有插件声明它，触发器在构造时 `onRequest` 订上                                                                                                                                                                       | 工作台运行时、设置都已经拿着插件表，不用另往下传一个触发器                                                                                                                                                                                                     |
| 插件运行时 `ctx.cardTypes.register` 也按声明核（跟组件一样），不在声明里的拒、记诊断；测试夹具 `test-cards` 的源清单补上它的 7 种卡片                                                                                                                                                               | 设计第 3.3 节「运行时核对」；卡片种类全部来自声明，代码里另登记一种会让宫格在插件跑前跑后不一样                                                                                                                                                                |
| 触发条件的推法（系统插件 `startup`、组件、插进别人口子的条目）挪进 protocol 的 `activationOf`，打包和测试构建拼夹具的注册表共用                                                                                                                                                                     | 只此一份：原来只在打包里有，测试构建的夹具不经打包，不挪就得另写一份                                                                                                                                                                                           |
| `PageActivator.activate(id)` 公开：按 id 触发一个插件的前端部分                                                                                                                                                                                                                                     | K6 的扩展点「按条目只叫醒一个」要用；测试帮手装插件也是「登记 + 触发」，跟页面同一条路                                                                                                                                                                         |
| 新诊断码 `start-timeout`（`seconds`）：前端 10 秒、后台 30 秒没起好                                                                                                                                                                                                                                 | 诊断码表只追加                                                                                                                                                                                                                                                 |
| 后台部分停的时候不等卡住的那一次起（`unload` 让正在起的那一次作废）；前端部分超时也不等它停完                                                                                                                                                                                                       | import、`apply` 卡住时撤 fiber 会一直等；正常退出只给 10 秒，也不能让一个插件卡住这个窗口                                                                                                                                                                      |
| 测试帮手 `@openatelier/host-core/place-package` 的 `placePluginPackage`：打好的包直接放进插件仓、记成已登记（可选记成转正过）                                                                                                                                                                       | 验收 5、17 要「不走装」把包放进去；K9 有了「装」也还用得上（测试要摆出特定的 `installed.json`）                                                                                                                                                                |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | 页面：`packages/client-core/src/plugins/page-activator.test.ts`「注册表来了只登记……」（声明了组件、没 import）、「换了代数……撤掉登记」。host：`plugin-service.test.ts`「启动时只起系统插件的后台部分……」（个人插件的 `host.js` 一次都没求值）；〔服务〕`apps/host/src/plugins.test.ts`「个人插件登记着、后台部分启动时不起，页面要了才起」                                          |
| A2       | `page-activator.test.ts`「……条件来了才按同源地址 import、apply 一次」（两个触发同时来只 import 一次、报 started）、「外壳经插件表要一个声明了的组件：触发它」；页签和设置卡接触发在 `workbench-runtime.ts` 的 `startTab`、`settings-contents.ts` 的 `start`，全量单测（工作台、设置、测试钩子）照过；第 5 条：`host-activator.test.ts`「只有前端部分、没转正：页面报起好就转正」    |
| A3       | `page-activator.test.ts`「有后台部分的：先请 host 带起来，host 回了才起前端部分」「测试构建编进页面的前端部分、后台部分在 host 的注册表里……」；`host-activator.test.ts`「没转正的后台部分：先记 trial 再 import；撑过 90 秒……转正」「已转正的不写 trial」「满 90 秒时这一代已经不在跑：不转正」「同时触发两次只起一次」                                                             |
| A4       | `host-activator.test.ts`「startup 触发启动就跑的那些」；`plugin-service.test.ts`「启动时只起系统插件的后台部分……」                                                                                                                                                                                                                                                                  |
| A5       | 两侧触发器的 `trigger(condition)` 按插件表、注册器的条件表找插件（`page-activator.test.ts`、`host-activator.test.ts`）；条件来自产物清单的 `activation`（`activationOf`，`product-manifest.test.ts` 照过）。谁发 `extension:` 归 K6                                                                                                                                                 |
| A6       | 后台：`loader/host-loader.test.ts`「连着 3 次失败才回 failed、交给 onFailed」「30 秒没完：start-timeout」；`host-activator.test.ts`「系统插件：换回上一版……马上再起」「官方插件：停用、撤掉」。前端：`page-activator.test.ts`「求值出错、入口形状不对：报 load-failed」「apply 抛错」「apply 10 秒没完：报 start-timeout」；`host-activator.test.ts`「页面报起不来：照第 6 条停用」 |
| A7       | `page-activator.test.ts`「取不到：只在这个窗口算，不报 host；下次触发（重连后）再取」                                                                                                                                                                                                                                                                                               |
| A8       | `apps/host/src/activation.test.ts`「验收 5」：真实 host 进程，SIGTERM、SIGKILL 各停一次再起，强杀以后再起一次、`welcome.plugins` 里还有演示卡；`installed.json` 没有 `trial`、没停用、没有问题记录。演示卡 v1 没有后台部分本来写不进 `trial`；「登记时不跑后台代码」由 `plugin-service.test.ts`「启动时只起系统插件的后台部分……」验                                                 |
| A9       | `apps/host/src/activation.test.ts`「验收 17」：先记 `trial`、host 以退出码 1 退出；再起 host，`welcome.plugins` 是上一版，`installed.json` 记 `skipped`、`fallback.now = 'previous'`、`crashed-during-trial`。启动那一步另有单测 `plugin-startup.test.ts`「上次留下的试用中」                                                                                                       |
| A10      | `apps/host/src/activation.test.ts`「正常退出先删 trial」（SIGTERM 退出码 0，`installed.json` 没有 `trial`）；顺序：`PluginService.stop` 先 `prepareToStop()`（记 `host-stopping`）再停插件，`host-activator.test.ts`「先删掉所有 trial 写好」。「有插件停不下来、拖到 10 秒强退」没另写进程级用例：`trial` 在停任何插件之前已经写好，强退碰不到它                                   |
| A11      | `git grep -nE "PLUGIN_SERVICES\|PluginSide\|isPluginServiceName\|PluginServiceName\|app\.paths\|AppInfo\['paths'\]\|\bapi: PLUGIN_API" -- ':!docs'` 只剩 `packages/protocol/src/config.ts:28` 一句注释提到 `ctx.app.paths.secrets`，照接口点 K14 ③ 归 K14 删；`pnpm typecheck` 过                                                                                                   |
| A12      | 全量单测 339 个文件、3709 条过（`vitest run --maxWorkers=4`，变基到 0251 之后）；Chromium 端到端全量过；`apps/host` 的 `plugins.test.ts`、`state.test.ts` 先 `activatePlugins` 再用 `demo-backend`；没为第 1 版插件留兼容（0251 已删掉它们和待改造名单）                                                                                                                            |
