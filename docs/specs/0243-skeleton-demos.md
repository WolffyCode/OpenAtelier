# 0243 插件机制骨架：demo v1 和测试夹具

> **状态：** 已完成
> **分支：** `feat/skeleton-demos`

## 背景

插件机制第二版的骨架要拿真插件从头走到尾：发版、检索、下载、装上、注册、触发、在画布上生效、更新、退回、撤回（《插件机制实现方案》块 D 的 K13a，维护者 2026-12-10 确认方案）。这份写其中「拿来验的东西」：两个 demo 插件的 v1 源码、testkit 里打夹具包的帮手、「import 时就让 host 退出」那一版、四个个人插件夹具。后面的 K3（运行时装载）、K5（注册和触发）、K6（服务中介）、K8、K9、K12 都拿它们验；v2 和坏的 v3 在 K13b 里做。

两个 demo 是仓库 `plugins/` 下新加的目录，不动现有插件（插件冻结管的是现有插件，维护者 2026-12-11 确认新目录不算）。

## 用户场景

1. 线 1 写 K3：开发 host 把 `plugins/demo-card` 当仓库插件登记，建一张演示卡能画出来。
2. 写 K5、K6、K9 的测试：testkit 的 `packPluginFixture(...)` 用测试钥匙把演示服务、演示卡打成签好名的包；同一份源码按两个版本号各打一个，拿来测更新、热换、退回。
3. 写 K5 的「崩在试用中」：打一个 import 时就让 host 退出的演示服务。
4. 写 K6、K10 的个人插件规矩：现打四个不签名的 `tester.*` 夹具，验 `allow`、`takes`、撞名、没声明就用。

## 验收标准

- [x] A1：演示服务 `openatelier.demo-service` v1（设计第 13.1 节）：系统插件，只有后台部分；提供 `openatelier.demo-service/echo` 1.0（方法 `echo`、话题 `ticks`，`allow` 和每个方法的 `risk` 写在契约里）；开口子 `openatelier.demo-service/greeters`（`role: provider`、`takeover: declared`），自己插 `plain`；`shared` 里声明主机范围的配置「假装这台主机没有回声」。
- [x] A2：演示卡 `openatelier.demo-card` v1（设计第 13.2 节）：官方插件，只有前端部分；一种卡片，卡里有输入框和「发送」、服务状态、`ticks` 的数、徽章，以及判断重没重建的「模型起来的时间」和只在内存里的计数；开口子 `openatelier.demo-card/badges`（`allow: system, official`），自己插「点」。
- [x] A3：两个 demo 的源清单过第 2 版的 schema，打包得出来、签得上测试钥匙（K2 的 `pnpm package:plugin`）。
- [x] A4：testkit 的 `plugin-fixtures.ts`：用测试钥匙打包签名；同一份源码按指定版本号重打；打出来的包只给测试用（放进假 GitHub 或本地导入），不进仓库。
- [x] A5：「import 时就让 host 退出」那一版演示服务打得出来（模块顶层 `process.exit`），只在测试里现打。
- [x] A6：四个个人插件夹具 `tester.greeter-new`、`tester.greeter-plain`、`tester.greeter-takes`、`tester.badge`（设计第 13.4 节）打得出来，不签名。
- [x] A7：demo 进不了安装包；没有改动现有插件目录。

## 设计

### 文件

| 东西                                                                          | 在哪                                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 演示服务：契约 `echoContract`、口子 `greetersPoint`、配置 `demoServiceConfig` | `plugins/demo-service/src/shared/index.ts`                                     |
| 演示服务的后台部分：提供回声、自己插 `plain`、跟着配置报能力                  | `plugins/demo-service/src/host/index.ts`、`ticker.ts`                          |
| 演示卡：口子 `badgesPoint`                                                    | `plugins/demo-card/src/shared/index.ts`                                        |
| 演示卡的前端部分：模型、视图、登记                                            | `plugins/demo-card/src/client/`                                                |
| 四个个人插件夹具                                                              | `tests/fixtures/plugins/{greeter-new,greeter-plain,greeter-takes,badge}`       |
| 第 2 版插件拿到的 ctx（只有类型）                                             | `packages/sdk/src/plugin-context.ts`，子路径 `@openatelier/sdk/plugin-context` |
| 打夹具包的帮手 `packPluginFixture`、`PLUGIN_SOURCES`、`CRASH_ON_IMPORT`       | `packages/testkit/src/node/plugin-fixtures.ts`                                 |
| 帮手起的子进程：按给定版本号打包、可选用测试钥匙签                            | `scripts/plugins/testing/pack-fixture.ts`                                      |

### 打夹具包的帮手

```ts
packPluginFixture({ source, version, outDirectory, overlay?, signingKeyPem? }): Promise<{ id, version, file, manifestFile, isSigned }>
```

- **起子进程跑脚本，不 import**：打包的代码在 `scripts/plugins/`（K2），testkit 不能依赖脚本，所以照 testkit 起 host 的做法（`host-process.ts` 按地址起 `apps/host`）起一个子进程跑 `scripts/plugins/testing/pack-fixture.ts`。它直接调 K2 的 `packagePlugin`，版本号用测试给的、不从 Git 历史算，给了私钥就用 K2 的 `signPluginPackage` 签（私钥写进临时文件、权限 600，打完删）。
- **覆盖**（`overlay`）：把源码拷进临时目录再盖文件，拷贝里 `node_modules` 的链接换成绝对路径，在仓库外照样找得到依赖；K13b 的 demo v2 也用它。不给覆盖就直接打仓库里的目录。
- **「import 时就让 host 退出」**（`CRASH_ON_IMPORT`）：在演示服务后台入口的最前面加「有 `OPENATELIER_HOME` 就 `process.exit(1)`」。testkit 起的 host 都带这个变量；K2 的记录子进程只带 `PATH`、`HOME`、`LANG`、`LC_ALL`、`TMPDIR`，所以打得出包。别的照 v1 原样，服务、口子都跟源清单对得上。
- 打出来的包放在测试给的目录里，只给测试用（假 GitHub、本地导入），不进仓库。

### 顺手修的：插进口子的条目，`takes` 不跟代码登记的比（K2 的打包，已报线 1 和主对话）

`tester.greeter-takes` 在源清单的条目上写了 `"takes": "openatelier.demo-service"`（设计第 13.4 节）；`takes` 只写在源清单里，代码登记的条目类型里没有它。K2 合产物清单时拿整条比，于是报「源清单里写的跟代码里登记的不一样」，带 `takes` 的个人插件都打不出包。改成比的时候去掉源清单那条的 `takes`，两边都有时留源清单那份（带着 `takes` 进产物清单）；别的字段不一样照旧报（`scripts/plugins/product-manifest.ts`，测试在 `product-manifest.test.ts`）。另外三处一样的打包报错写法提成 `self-check.ts` 的 `readablePackagingError`。

### 新 ctx 的类型先落进 sdk（主对话 2026-12-11 定）

demo 照需求 0238「设计」第 3～5 条冻结的 ctx 写：演示服务要 `services.provide`、`setCapability`、`extensions.read`、`extensions.contribute`，演示卡要 `services.use`、`extensions.read`，K2 打包的替身 ctx 也只认这几样。所以 K13a 把这几样的**类型**落进 sdk，用最终的名字；实现归 K5（`app.pluginApi`）、K6（`services`、`extensions`、门面）、K14（`secrets`）、K15（服务状态），它们落实现时在同一次改动里删掉旧的。

**放子路径、不进主入口**：`ProvidedService`、`ServiceStatus`、`TopicListener` 跟主入口里同名的旧东西撞名。查过：旧的三样都被冻结中的现有插件按名字 import（`ProvidedService` 在引擎插件，`ServiceStatus` 在引擎插件和 agent对话树，`TopicListener` 在目录树），testkit、client-core、host-core 也在用，不能把旧的改成内部的。所以新的放 `@openatelier/sdk/plugin-context`，K6 删旧的时并回主入口（`ServiceStatus` 是 K15），写进需求 0238「旧东西由谁删」。

**有类型、没实现的这一段**：第 2 版插件照这些类型写得出来、打得了包，但在 K3（装载）、K5（注册和触发）落地前加载不起来；demo 在那之前也本来就跑不起来，所以这一段不影响谁。

### 门禁改动：check:plugins 认第 2 版的源清单（主对话 2026-12-11 定，仓库规矩第 9 条）

长期分支上的 `check:plugins` 只认第 1 版清单，demo 和个人夹具的 `formatVersion: 2` 会报「格式太新」，`package.json` 写法也对不上。K13a 只教它**认得 2**：格式号是 2 的目录用 sdk 的 `sourceManifestSchema` 核，再核目录名和 id、`package.json`、id 不重复（`scripts/lib/plugin-repository.ts` 的 `scanSecondFormat`）；第 1 版的检查一条不变。只对第 1 版的几条（版本号 `0.0.0`、`engines`、官方命名空间、两半入口）不套在第 2 版上：版本号由打包从 Git 历史算，其余由 K2 的打包检查管。「名单外格式号 1 就失败」和删掉第 1 版的读法留给 K3。

### 门禁改动：插件可以 import type 别的插件的契约（主对话 2026-12-11 定，仓库规矩第 9 条）

设计第 5.2、13.1 节：契约归提供方插件，使用方只 `import type` 它，打包时擦掉。演示卡要演示服务的 `EchoContract`，个人夹具要两个 demo 的口子契约；可依赖边界检查只许插件依赖 sdk、ui、testkit。改成（`scripts/check-dependencies.ts`，规则同步进 `docs/architecture.md`「依赖方向」）：

- 插件可以把别的插件写进 `devDependencies`；写进 `dependencies` 就失败（`checkPluginDependencies`）。
- 插件源码里从别的插件那里只许 `import type`、`export type`；值导入、只给名字标 `type` 的 `import { type X }`（仓库开着 `verbatimModuleSyntax`，这句照样留下导入）、副作用导入、`export *`、动态 `import()` 都失败，报「别的插件的代码只能 import type，运行时经服务中介和扩展点」（`checkPluginTypeImports`）。类型位置的 `import('…')`、`typeof import('…')` 打包时擦掉，放行。来源不是写死地址的动态 `import()` 核不了是不是别的插件，插件里也不许（现有插件里没有这种写法）。
- **用解析器判，不用正则**（0243 一审 M1）：用 vite 的 `parseAst`（K2 的构建里已经在用）按语法树认 `ImportDeclaration` 的 `importKind`、带来源的 `export` 的 `exportKind`、任何位置的 `ImportExpression`、`import x = require(…)`；带注释的多行导入、模板字符串、紧挨着的 `from` 都认得出，注释和字符串里的字样不算。正则写法这几种都会漏或者错拦。
- 依赖方向的其余规矩不变：插件照样不能依赖入口和 sdk、ui、testkit 以外的公共包。

### 演示卡怎么知道对着哪台主机（主对话 2026-12-11 定）

页面上的门面每次要 `hostId`，0238 冻结的页面 ctx 里没有拿它的路，也不改那份。走设计第 7.2 节「页签带 `hostId`」同一个口子：ui 的 `ViewProps` 加只读可选的 `hostId`（只加类型），K7 按页签存的 `hostId` 来填。演示卡拿不到它时只显示「关掉重开」，跟第 7.2 节对旧页签的规矩一样，不从别处补主机。

### 跟设计的出入

| 出入                                                                                                                   | 为什么                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 配置分类叫 `openatelier.demo-service`，不是设计第 13.1 节写的 `openatelier.demo-service/settings`                      | 配置分类只许内核短名或插件 id（`assertConfigCategory`），带 `/` 的过不了                                                                   |
| 演示卡的前端代码放 `src/client/`，`package.json` 的 `.` 指过去                                                         | 仓库的 tsconfig、lint、测试按 `plugins/*/src/client` 收，放别处要另改一圈配置                                                              |
| 个人插件夹具放 `tests/fixtures/plugins/`，不放 testkit                                                                 | 那里是仓库放夹具插件的地方，类型检查、lint、依赖检查、插件合规都按它收；testkit 的打包帮手按路径打它们                                     |
| `ViewProps` 加可选的 `hostId`（ui），K7 按页签的 `hostId` 填                                                           | 设计第 7.2 节只说页签带 `hostId`，没说组件怎么读到；0238 冻结的页面 ctx 没有主机，不动它（主对话 2026-12-11 定，已写进实现方案 K7 那一行） |
| 需求 0238 第 5 条写的 `ComponentRegistration`、`CardTypeRegistration` 用现有的 `ComponentRegistry`、`CardTypeRegistry` | sdk 里登记表就叫这两个名字，形状一样；0238 原地改                                                                                          |
| 打夹具包的帮手起子进程跑 `scripts/plugins/testing/pack-fixture.ts`，不在 testkit 里直接调打包                          | 打包的代码在脚本里（K2），testkit 不能依赖脚本；跟 testkit 起 host 一个做法                                                                |
| 「import 时就让 host 退出」只在有 `OPENATELIER_HOME` 的进程里退                                                        | 无条件退出的话 K2 的记录子进程先退，打不出包                                                                                               |

## 已定的默认

| 默认                                                                                                                                                                                          | 理由                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 两个 demo 放在仓库 `plugins/demo-service`、`plugins/demo-card`，v2、坏的 v3 不进仓库（K13b 在 testkit 里做覆盖）                                                                              | 设计第 13.3 节                                                           |
| 个人插件夹具不进 `plugins/`，测试时现打                                                                                                                                                       | 设计第 13.4 节；它们只为验安全边界                                       |
| `ticks` 在第一个订阅方来时开始每秒推，最后一个走了就停；带游标来的一律回整份（`cursor-expired` 或 `epoch-changed`）                                                                           | 演示服务不留历史，回不了增量；够验换代后重要整份                         |
| 配置一开始就开着「假装没有回声」时，门面先 `online` 一下再变 `unavailable`：演示服务先 `provide`（默认「有」），再订配置报能力（0243 一审 S2）；K6 的测试要等到 `unavailable`，别一开场就断言 | 订配置是异步的，先提供服务才不耽误启动；短暂的 `online` 不影响验「能变」 |
| 回声找不到指定的说法时回 `NOT_FOUND`                                                                                                                                                          | 让测试分得清「没这种说法」和服务不在                                     |
| `tester.greeter-plain`、`tester.greeter-takes` 说的时候带前缀（「原样：」「顶替：」）                                                                                                         | 回来的 `by` 之外，从字面上也看得出是谁说的                               |
| 测试里系统插件核包时现拼一条总清单条目（`kind: system`、包的 sha256 和指纹）                                                                                                                  | 五关第四关要系统插件在总清单里也写着「系统」；真条目由流水线（K12）写    |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1       | 源清单过 `sourceManifestSchema`（`check:plugins`）；`pnpm package:plugin demo-service` 打出的产物清单：`parts` 是 host、shared，`activation` 是 startup 和 `extension:openatelier.demo-service/greeters`，服务带契约（`allow`、`echo` 的 `risk: read`、`ticks` 的 `sequence: source`），口子带 entry 的 JSON Schema，条目 `plain`，`inject.host` 是 `openatelier.shell/config` |
| A2       | `pnpm package:plugin demo-card`：`parts` 是 page、style、shared，`activation` 是 `component:openatelier.demo-card/card` 和 `extension:openatelier.demo-card/badges`，组件和卡片种类各一，条目「点」，`inject.page` 是回声服务；类型检查、lint 过（运行要等 K3、K5、K6）                                                                                                        |
| A3、A4   | `packages/host-core/src/plugins/package/demo-packages.test.ts`「两个 demo 用测试钥匙签得上、过五关……」：经 testkit 帮手打包签名，K2 的 `unpackPluginPackage` 拆、`verifyPluginPackage` 核过，种类按签名算出 system、official；同一份源码按 0.2.0-beta 重打，版本号变、指纹不变                                                                                                 |
| A5       | 同一文件「import 时就让 host 退出……」：打得出、签得上、核得过，`host.js` 里有退出那句                                                                                                                                                                                                                                                                                          |
| A6       | 同一文件「四个个人插件夹具……」：不签名打得出，核出来是个人插件；`tester.greeter-takes` 靠上面那处顺手修才打得出                                                                                                                                                                                                                                                                |
| A7       | `plugins/bundled.json` 里没有 demo；对长期分支的改动里 `plugins/`、`tests/fixtures/plugins/` 下只有新加的六个目录                                                                                                                                                                                                                                                              |
