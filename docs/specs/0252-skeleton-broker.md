# 0252 插件机制骨架：服务中介和扩展点

> **状态：** 进行中
> **分支：** `feat/skeleton-broker`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版里，插件之间、插件和内核之间不直接拿对方的对象，一律经壳子里的**服务中介**和**扩展点登记表**（《插件机制代码架构设计》第 5、6 节，《插件机制实现方案》块 E 的 K6）：

- 服务：使用方拿到的是壳子在注册时就建好的**门面**，提供方起来时把实现挂上去、停了摘下来，门面不变；使用方在提供方换代时不重建（设计第 5.1 节：cordis 的 `inject` 做不到这一点，同名服务只能有一个提供方，也做不到「用到时再叫醒」）。
- 扩展点：口子和条目的静态部分在注册时进登记表，读的一方按条目叫醒贡献方（`load(entryId)` 只叫醒挑中的那一个），每次注册都按 `allow`、`takeover` 加 `takes`、`entry`、`requires.extensionPoints` 核。

现在（需求 0250 合进来以后）：插件后台部分还是经旧的 `ctx.remote.provide` 直接往 host 的服务表 `RemoteHub` 里放实现，服务名的归属靠 `assertCanProvide` 按前缀拦（`packages/host-core/src/plugins/service-ownership.ts`）；页面上调 host 的服务走 `hosts.proxy(契约)`，页面这一侧还校验一次入参和出参（`packages/client-core/src/hosts/service-proxy.ts:49`、`:61`）；第 2 版 ctx 的 `services`、`extensions` 只有类型（`@openatelier/sdk/plugin-context`），没有实现，两个 demo 照新 ctx 写，一 `apply` 就抛，所以 0250 的验收 17 用了「后台入口换成空 `apply`」的覆盖。测试夹具 `test-cards`、`demo-backend` 还是第 1 版写法（导出 `inject`、用 `ctx.remote`、`ctx.state`），两个加载器为它们留着「入口自己导出 `inject`」的读法。

这份把两侧门面、提供方挂实现、扩展点登记表、`plugin-rules` 接上，并删掉上面这些旧东西。装的时候的核对（确认卡、拒装）是 K9，画布上的占位是 K7。

## 用户场景

1. 演示服务（系统插件）启动就跑，`provide` 回声服务；演示卡的前端部分 `ctx.services.use('openatelier.demo-service/echo')` 拿到门面，建卡以后点「发送」，`echo` 回来，`ticks` 每秒在跳，徽章显示「点」。
2. 演示服务换了一代（同一份源码重打成新版本号）：演示卡不重建（起来的时间不变、计数不归零），门面状态 `online → updating → online`，`ticks` 换代后整份接上、原因 `epoch-changed`，不重号不跳号。
3. 演示服务的配置打开「假装这台主机没有回声」：门面变 `unavailable`，带原因；调用回「这台主机没这项能力」，插件不被当成起不来；关掉恢复 `online`。
4. 一个插件没在 `requires.services` 里写就 `use` 别人的服务：当场抛「没有声明」。
5. 个人插件调只给系统插件用的方法（比如内核 `plugins` 服务的 `activate`）：门面不发，回「不给个人插件用」。
6. 要「亲手点」的方法（`requiresGesture`）不在真的点击、按键里调：门面不发。
7. 演示服务收到 `echo { greeter: 'plain' }`：经登记表 `load('plain')` 只叫醒 plain 的贡献方（它自己），拿到 `greet`。
8. 个人插件夹具插进只收系统和官方的口子、在 `declared` 的口子里占别人的位置不写 `takes`：注册时被拒，诊断写清是哪个口子、撞了谁；写了 `takes` 的照常登记。

## 验收标准

- [ ] A1：**页面门面**。前端部分的 `ctx.services.use(name)` 回 `PageServiceFacade`，同一个插件对同一个名字拿到的永远是同一个对象；`call`、`subscribe` 按 `hostId` 找连接、按 `<服务名>.<成员>` 发，页面这一侧不再校验入参、出参（`service-proxy.ts` 的两次校验去掉，内核的 `hosts.proxy` 同一条下层）；`status(hostId)`、`onStatus` 按连接和 host 报的服务状态算：连接不在线 `offline`、host 没报这个服务 `missing`、报的版本不够 `requires` 要的 `incompatible`（带两边的版本），其余照 host 报的（`starting`、`online`、`updating`、`unavailable`、`offline`）。
- [ ] A2：**主机门面**。后台部分的 `ctx.services.use(name)` 回 `LocalServiceFacade`：进程内调同一台 host 上的服务（插件的和内核的），入参、出参照样按契约在提供方这一侧校验；提供方换代时门面不变；`status()`、`onStatus` 跟页面同一套状态。
- [ ] A3：**挂实现**。注册时按产物清单 `registrations.services` 给每个 `side: host` 的服务建一个门面槽，常驻 host 的服务表（没人挂实现时报 `offline`，带原因）；`ctx.services.provide(contract, impl, { capability })` 只认自己清单里声明了的服务、契约版本跟清单一样，不然抛错、记诊断；挂上以后 `capability.available` 为真报 `online`、为假报 `unavailable`；`setCapability` 换状态并推 `host.status`；`withdraw` 或插件停了摘掉实现，门面回 `offline`。
- [ ] A4：**`requires` 拦截**（验收 26）：`use`、`extensions.read`、`extensions.contribute` 的名字不在清单 `requires`（服务在 `requires.services`，硬的、可选的都算；口子在 `requires.extensionPoints`）里，也不是自己名下的，当场抛「没有声明」。可选的服务没人提供时 `use` 照样回门面，状态 `missing`。
- [ ] A5：**`allow` 按调用方核**：两侧门面每次 `call`、`subscribe` 都按调用方插件的种类（`kind`，按签名算）核方法上的 `allow`、没有就核服务的 `allow`，不在里面的不发、回 `FORBIDDEN`。内核 `plugins` 服务的 `activate`、`reportPageStart`（`allow: []`）插件调不到；内核自己经 `hosts.proxy` 调不受影响。
- [ ] A6：**`requiresGesture`**：页面门面调这种方法时，此刻不在用户亲手的一次点击、按键里（入口给的 `isUserGesture`）就不发、回 `FORBIDDEN`。
- [ ] A7：**话题换代**：由提供方编序号的话题，host 的门面把 epoch 包成「`hostEpoch` + 提供方 id + 代数 + 提供方自己的 epoch」，转给提供方时拆开；订阅带来的游标不是这一代的，门面把它剥掉、提供方回整份，原因写 `epoch-changed`。提供方换代时门面先标 `updating`（订阅照「不可用」关掉、页面挂起），新一代挂上回 `online`，页面带旧游标重订。〔服务〕P3 的自动化版：演示服务从 v1 换成重打的 v1（新版本号），页面门面是同一个对象，`ticks` 先 `updating` 再整份接上，开场原因 `epoch-changed`，重号、跳号、串版都是 0。
- [ ] A8：**`unavailable`**（验收 27 的〔服务〕那半）：演示服务的「假装没有回声」打开，门面变 `unavailable`、带原因，调用回 `UNAVAILABLE`；`installed.json` 里不记试用、不换回、没有问题记录；关掉恢复 `online`。
- [ ] A9：**扩展点登记表**（两侧各一份，在壳子里）：注册时登记口子（`registrations.extensionPoints`）和条目的静态部分（`registrations.extensions`）；`read(name)` 回的读者 `items()` 列现在登记着的（静态字段、归谁、`isLoaded`）；`load(entryId)` 只触发这一条的贡献方（`extension:<口子>` 条件，按插件 `activate`），等它 `contribute` 了这一条的运行时部分，回静态字段加运行时部分，没有这一条回 `undefined`；`activate()` 叫醒全部；`subscribe` 有增减就通知。`contribute` 只收自己清单里静态声明了的那一条（同口子同 id），不然抛错、记诊断；贡献方停了运行时部分自动撤，静态部分留着；口子的主人重载时登记表还在。
- [ ] A10：**`plugin-rules`**（sdk 新文件，纯函数，注册和 K9 的装共用）：贡献方 `requires.extensionPoints` 写了这个口子、版本够；种类在口子的 `allow` 里；`takeover: declared` 的口子里同一位置已被系统、官方插件占着，没写 `takes: <它的 id>` 的拒（写清撞了谁）、`never` 的口子后来的拒；静态字段对得上口子的 `entry`（JSON Schema）；依赖方向（设计第 2.2 节）。每种拒法一条单测。注册时每次都核（种类按签名算，换版本、导入以后会变），被拒的条目不进登记表、记诊断，插件其余部分照常登记。〔服务〕K13a 的个人插件夹具放进插件仓：`tester.badge` 插只收系统和官方的「演示卡上的徽章」被拒；`tester.greeter-plain` 在 `greeters` 里登记 `plain`、不写 `takes` 被拒（撞了演示服务）；`tester.greeter-takes` 写了 `takes` 照常登记（验收 23～25 的规则那半）。
- [ ] A11：**demo 建卡跑通**（K3 挪过来的）：端到端里演示服务、演示卡 v1 打包放进测试 host 的插件仓，从宫格建一张演示卡：「发送」→ `echo` 回来，徽章显示「点」，`ticks` 在跳。
- [ ] A12：**0250 验收 17 改回真 v1**：`apps/host/src/activation.test.ts` 里「后台入口换成空 `apply`」的覆盖（`QUIET_IN_HOST`）去掉，上一版用真的演示服务 v1；换回以后断言回声服务真的能调（0250 复审建议 d）。
- [ ] A13：**插件登记的设置页签**端到端按新写法重写（原 `tests/e2e/settings/plugin-settings-tabs.spec.ts`，在 `uninstalled-plugins/related-tests/` 里留作参考）。新写法见「跟方案、0238 的出入」第 1 条，等主对话定。
- [ ] A14：**删旧的**（需求 0238「旧东西由谁删」表归 K6 的行）：`ctx.remote`、sdk 的 `RemoteService` 和旧 `ProvidedService`、`service-ownership.ts`（`assertCanProvide`、`ServiceNotOwnedError`）；两个加载器里「入口自己导出 `inject`」的读法，夹具 `test-cards`、`demo-backend`、`test-settings` 改成第 2 版入口；`installFixture`、`scripts/plugins/testing/install-fixture.ts`、testkit 的 `installPluginFixture`、`startHostWithPlugins` 换成 `packPluginFixture` 打包再放；子路径 `@openatelier/sdk/plugin-context` 并回主入口（新旧 `TopicListener` 合成一个名字，`ServiceStatus` 从 protocol 转出）；host 侧 `ctx.config` 的类型改成 `HostConfigStore`、落在 `HostPluginContext`（K15 审核员 357d90b9 提）。附 grep 命令和输出。
- [ ] A15：现有测试照过：全量单测、Chromium 端到端全量、`apps/host` 的契约测试；`pnpm typecheck`、`pnpm lint`、`check:quick` 全绿。

## 设计

### 跟方案、0238 的出入（待主对话定）

1. **「插件登记的设置页签」没有可依的新写法**。方案 K6 要「按新写法重写」它的端到端，可第 2 版清单把 `settingsTabs` 列为保留字段（出现就构建失败），设计第 3.2 节、第 15.2 节写的是「插件怎么往设置里贡献页等设置的扩展机制定了再加」；冻结的两侧 ctx 也没有 `settingsTabs`。夹具 `test-settings` 现在靠 `ctx.settingsTabs.register`（旧写法、导出 `inject`）。
   - **推荐**：内核在页面侧开一个口子 `openatelier.shell/settings-tabs`（`side: page`、`allow` 三种都收、`takeover: never`、`entry` 是页签的静态字段：`id`、`title`、`icon`、`color`、`columns`，`id` 必须以贡献方的 id 开头、`columns` 只能写自己声明的组件），设置框架读这个口子列出插件页签；页签里的卡按 `component:` 触发起。设置夹具在清单 `contributes.extensions` 里静态写页签，没有运行时部分。这样设置页签是扩展点「内核开口子」的第一个真用户，端到端按原来那条用例的意思重写（三种排法、停用就没了），`ctx.settingsTabs` 的插件那一半删掉，`registerSystem` 照旧给壳子。以后设置搬成插件时，口子跟着改名 `openatelier.settings/tabs`（扩展点规范第 256 行），形状照设置部门定稿再加字段。
   - 另一条路：这条端到端不在 K6 做，等设置的扩展机制定了再写；`test-settings` 夹具和用它的用例一起删。缺点是插件页签这条链路骨架期间没有测试。
2. **`allow` 在门面里核，不加线上字段**。设计第 5.2 节说「调用方是谁是页面内核的门面自己报的」。推荐页面门面在发之前自己按调用方种类核（页面从注册表拿得到提供方的契约描述和调用方的 `kind`），线上的 `req` 帧不加字段、host 不再核页面调用方；host 上的 `LocalServiceFacade` 同样在进程内核。两边防的都是「诚实的插件没声明就用」（设计第 5.2 节「不是安全边界」），在哪核效果一样，少改协议。
3. **页面侧的 `provide` 先从类型里拿掉**。0238 冻结的 `PagePluginContext.services` 有 `provide`，可页面上没有「用页面侧服务」的门面（`use` 只回带 `hostId` 的 `PageServiceFacade`），两个 demo、夹具都不用它；实现它就只能写一个调了就抛的桩。推荐这份从类型里删掉，等页面侧服务有了使用方的接口再一起加（设计第 5.2 节注释里已写「以后页面上用页面侧的服务」）。
4. **「第一次调用会触发提供方」留到第一个按需起的提供方**。设计第 5.2 节写了这条、也写了「骨架里提供服务的只有系统插件，它启动就跑，这条以后验」。按需起要让页面在 `starting` 时照样发订阅、host 收下挂着等提供方起好（现在 `starting` 算不可用，订阅挂起、请求不发，`connection.ts:305` 也拒），改动跨两侧。推荐这份门面槽只报状态（提供方正在起 `starting`、没在跑 `offline`），不在调用时触发；放进设计第 15.2 节「以后」。
5. **`topic-subscriptions.ts` 不改**。方案第 1.2 节文件表写 K6 改它「按 hostEpoch + 提供方 + 代数处理 epoch-changed」；设计第 5.3 节（主对话 2026-12-10 定）后来定的是「认游标的是 host 的门面……页面这一侧一行不改」。照设计：页面照旧带着游标重订，由 host 剥游标、回整份。
6. **`ctx.config` 只加后台那一侧**。0238 冻结的两侧 ctx 都没有 `config`；方案 K6 写了「host 侧 `ctx.config` 的类型改成 `HostConfigStore`、落在 `HostPluginContext`」。照方案只给后台部分加 `config: HostConfigStore`（在插件的隔离上下文上挂 host 的配置服务），前端部分不加（演示服务读配置走 `services.use`，前端插件的模型拿到的是画布的 ctx，读配置照旧）。

### host 这一侧（`packages/host-core/src/`）

| 类                  | 文件                                     | 做什么                                                                                                                                                                                         |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RemoteHub` 改      | `remote/remote-hub.ts`                   | 退回成内核自己的服务表：不再是 cordis 服务 `remote`，内核（配置、状态、文件、插件、软件更新、`host`）和测试入口的服务照旧经它 `provide`；插件的服务只经门面槽挂进来                            |
| `ServiceSlot` 新    | `services/service-slot.ts`               | 一个插件服务的门面槽：契约描述来自提供方的产物清单；挂实现、摘实现、`setCapability`、`updating`；状态按设计第 5.3 节算，推 `host.status`；由提供方编序号的话题包、拆 epoch，剥不是这一代的游标 |
| `HostServices` 新   | `services/host-services.ts`              | 后台 ctx 的 `services`：`use` 回 `LocalServiceFacade`（核 `requires`、`allow`，进程内调，按契约在提供方这一侧校验），`provide` 找自己名下的门面槽挂上                                          |
| `HostExtensions` 新 | `extensions/host-extensions.ts`          | host 侧的扩展点登记表和后台 ctx 的 `extensions`：注册时登记口子、条目（每次按 `plugin-rules` 核），`load` 经 `HostActivator.activate(id)` 只叫醒那一个贡献方                                   |
| `HostRegistrar` 改  | `plugins/registration/host-registrar.ts` | 登记时建门面槽、登记口子和条目；撤掉时摘掉                                                                                                                                                     |
| `HostLoader` 改     | `plugins/loader/host-loader.ts`          | 删「入口自己导出 `inject`」；起之前在插件的隔离上下文上挂 `services`、`extensions`、`config`                                                                                                   |
| `PluginService` 改  | `plugins/plugin-service.ts`              | 换代时先把它提供的门面槽标 `updating` 再停旧的；删 `assertCanProvide`                                                                                                                          |

### 页面这一侧（`packages/client-core/src/`）

| 类                    | 文件                         | 做什么                                                                                                                                                                                                                                    |
| --------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service-proxy.ts` 改 | `hosts/service-proxy.ts`     | 去掉入参、出参校验，只剩按 `hostId` 路由；内核的 `hosts.proxy` 和插件的门面共用                                                                                                                                                           |
| `PageServices` 新     | `plugins/page-services.ts`   | 前端 ctx 的 `services`：`use` 回 `PageServiceFacade`（按插件、名字缓存同一个对象），契约描述从本机 host 注册表里提供方那一条（内核服务从 protocol 的契约）来；核 `requires`、`allow`、`requiresGesture`；状态按连接和 host 报的服务状态算 |
| `PageExtensions` 新   | `plugins/page-extensions.ts` | 页面侧的扩展点登记表和前端 ctx 的 `extensions`：跟着 `PluginTable` 的注册表登记口子、条目，`load` 经 `PageActivator.activate(id)` 只叫醒那一个                                                                                            |
| `PageLoader` 改       | `plugins/page-loader.ts`     | 删「入口自己导出 `inject`」；起之前在插件的隔离上下文上挂 `services`、`extensions`                                                                                                                                                        |

### 两侧共用（`packages/sdk/src/`、`packages/protocol/src/`）

- `plugin-rules.ts`（sdk 新）：`checkExtensionEntry`、`checkDependencyDirection` 等纯函数，回「通过」或「拒，带诊断」；注册（这份）和装（K9）都用。
- `plugin-context.ts` 并回主入口：两侧 ctx、门面、新 `ProvidedService` 从 `@openatelier/sdk` 导出；`remote.ts` 只留实现类型（`ServiceImplementation`、`CallContext`、`TopicSink`……），删 `RemoteService`、旧 `ProvidedService` 和 `declare module 'cordis'` 里的 `remote`。
- 诊断码表追加：`undeclared-service`（`provide` 了清单里没声明的服务）、`extension-rejected`（条目被 `plugin-rules` 拒，带 `point`、`reason`、撞了谁）。

## 已定的默认

| 默认                                                                                                                                            | 理由                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 自己名下的服务、口子不用写进 `requires`：演示服务往自己的 `greeters` 里插 `plain`、读自己的口子，插件的前端部分用自己后台部分的服务，都算声明过 | `requires` 管的是「用别人的」；源清单 schema 也不许把自己写进 `requires.plugins`                            |
| 条目的静态字段按口子 `entry` 的 JSON Schema 核，用 zod 的 `z.fromJSONSchema` 转回 schema 再核                                                   | 产物清单里存的就是 JSON Schema；不另引校验库                                                                |
| 被 `plugin-rules` 拒的条目只是那一条不登记，插件的组件、服务照常登记                                                                            | 一条条目写错不该让整个插件起不来；装的时候（K9）整包拒，注册时只是兜底                                      |
| 测试入口的服务（`testOnlyServices`、testkit 的 `fakeAgentsServices`）改成拿内核的服务表 `provide`，不再经 `ctx.remote`                          | 它们按内核算（需求 0242），不经插件仓，也就不走门面槽                                                       |
| `demo-backend` 的后台部分改成 `ctx.services.provide` 计数服务、`ctx.services.use('openatelier.shell/state')` 存数                               | 第 2 版 ctx 没有 `state`；清单 `requires.services` 补上状态服务                                             |
| 组件类条目「同一张卡里连着出错 3 次就停用」不在这份                                                                                             | 这条管的是条目在卡里画出来以后（设计第 6.1 节），骨架的口子没有画进卡里的组件条目，跟第一个这样的口子一起做 |

## 验收记录

（做完填）
