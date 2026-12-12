# 0266 界面框架插件化：端到端测试 host 夹具

> **状态：** 已完成
> **分支：** `feat/ui-e2e-test-host`

## 背景

画布、侧边栏、设置接下来一块块搬成页面侧的界面系统插件（0265 已经让页面能跑它们）。搬过去以后，页面上的画布、设置不再编进页面，而是从本机 host 的插件仓里取：端到端测试的页面必须连着一台装好这些插件的 host 才有画布、有设置。

现在的端到端离这一步还差三件：

- **画布那 118 条不连 host。** 它们打开测试构建的页面就测，画布在壳子里，用不着 host。
- **连 host 是页面起来以后经测试钩子加的**（`connectHost` 调 `openatelierTest.hosts.add`）。整页重载以后测试钩子加的 host 就没了；界面系统插件又要在页面一起来时就从本机 host 的 `welcome` 拿到版本组，事后加就晚了。0265 的 `ui-group.spec.ts` 为此另写了一份「像 Mac 客户端 preload 那样交本机 host」的接法，跟 `connectHost` 是两份。
- **每次起 host 都现打包。** 签名钥匙每个进程现生成一把，Playwright 每个 worker 是一个进程，打好的包只有本进程起的 host 认。

这一份把夹具搭好：整次运行开头打一次界面系统插件的包，端到端的每台 host 都装上它们；页面像 Mac 客户端那样，一起来就连着本机 host，整页重载以后照样在。画布 118 条、设置 27 条改走它，在「测试 host + 还在壳子里的画布和设置」上照过。现在 `plugins/` 下还没有带 `uiRole` 的系统插件，打出来的是 0 个包；「打一次、放进 host、host 下发版本组」这条路用 0265 的假界面系统插件验。

## 用户场景

1. 用户照常用，看不出变化（只动测试）。
2. 以后画布、设置搬成插件的那几份，端到端不用改接法：插件进了 `plugins/`、带上 `uiRole`，整次运行开头就打进包，每台测试 host 都装着它。

## 验收标准

- [ ] 整次运行开头（Playwright `globalSetup`）打一次包：`plugins/` 下 `kind: system`、带 `uiRole` 的插件，用这次运行的测试钥匙签名；worker 里起的 host 认这把钥匙。（〔服务〕：用 `tests/fixtures/plugins` 的假画布插件验：打一次，放进两台 host，两台都在 `welcome.uiGroup` 里下发它、角色是 `canvas`）
- [ ] 端到端里页面连的 host 都经 testkit 的 `startTestHost` 起：每条用例一台，数据目录是临时的，插件仓里放好这次运行打的包，再加用例自己要的插件。
- [ ] 页面连 host 只有一种接法：像 Mac 客户端的 preload 那样，在页面脚本跑之前交本机 host；整页重载、同一个浏览器上下文里新开的页面，照样连着它。用例能换一台 host、能拔掉（验「还没连上后台」）。
- [ ] `ui-group.spec.ts` 删掉自己那份接法，6 条照过。
- [ ] canvas-shell 118 条、设置 27 条改走夹具照过；报改前改后的条数和 `skip`、`fixme`。
- [ ] 演示卡、插件页、插件文件这几组连 host 的端到端也走同一个接法、同一个 `startTestHost`，照过。
- [ ] 合进 alpha 以后软件照常能用：只动测试和测试帮手。
- [ ] 5173 上无变化。

## 设计

只动测试帮手，不动协议和产品代码。testkit 是插件自己的端到端也会用的帮手（`plugins/<名字>/e2e/` 只能按包名导入），这次加的东西都放在 testkit。

### 整次运行打一次包

- `playwright.config.ts` 加 `globalSetup: tests/e2e/global-setup.ts`。它调 testkit 的 `packUiSystemPlugins`：读 `plugins/*/plugin.json`，挑 `kind: system`、带 `uiRole` 的，照 `pnpm package:plugin` 现打（`packPluginFixture`），用测试钥匙签名，打进一个临时目录，写一份包的清单。目录经环境变量交给 worker（Playwright 的 `globalSetup` 改的 `process.env` 会带给 worker），跑完由 `globalSetup` 回的收尾函数删掉。
- **签名钥匙整次运行一把**：`test-signing.ts` 现在每个进程现生成一把；改成环境变量里有就用它（`globalSetup` 把自己那把放进去），没有才现生成。单测进程没有这个变量，照旧各用各的。钥匙只在测试里，正式的 host 由主进程交更新上下文，走不到它。
- **lint 规则**：Playwright 加载 `globalSetup` 只认默认导出（取模块的 `default`），跟 `playwright.config.ts` 一样。按仓库 `CLAUDE.md` 第 9 条「规则确实不适用时改规则本身」，把 `tests/e2e/global-setup.ts` 加进 `.oxlintrc.json` 里「工具要求默认导出的文件」那张表，不加豁免注释。
- 不走开发入口的仓库插件那条路（`apps/host/src/repo-plugins.ts`，只在开发 host 里）：端到端的 host 跟用户机器上一样，从插件仓读签了名的包。

### 每条用例一台测试 host

- testkit/e2e 的 `startTestHost(options)`：`startHostWithPlugins` 起一台 host（测试入口 `example-host.ts`），插件仓里先放这次运行打的包，再放用例自己要的（`plugins`，照旧现打），可以接假市场。`shouldPlaceUiSystemPlugins: false` 不放这次运行打的包：0265 的版本组用例要用假的界面系统插件担角色，不能跟真的撞。
- **每条用例一台，不是每个用例文件一台**：设置那几组会写配置文件，一个文件共用一台会串；起一台空 host 约 0.3 秒、放一个包约 0.4 秒（本机实测），按条起不贵。端到端 3 个 worker，同时最多 3 台 host，跟方案一样。
- testkit/e2e 导出带夹具的 `test`：`testHost` 每条用例起一台、交给页面，跑完停掉；`test.use({ testHostPlugins })` 加这组用例要的插件（设置组要 `config-toggle`）。canvas-shell、设置两组改从这里拿 `test`。

### 页面一起来就连着本机 host

- testkit/e2e 的 `plugLocalHost(context, host)`：在浏览器上下文上装一次（同一个上下文装第二次只换 host）：
  - `addInitScript` 在页面脚本跑之前放好 `openatelierLocalHost`，跟 Mac 客户端 preload 给的形状一样（`apps/web/src/desktop-bridge.ts` 的 `LocalHostSource`）；它经 `exposeBinding` 问测试这一刻插的是哪台 host。
  - 页面同源的 `/plugins/…` 原样转给这一刻插的那台 host（原来的 `routePluginFiles` 挪到上下文上）。
  - `unplugLocalHost(context)` 拔掉：之后打开的页面没有本机 host。
- `connectHost(page, host)` 照旧（插上、打开页面、等它在线、回 `hostId`），改用上面这条路；原来经测试钩子 `hosts.add` 加 host 的那段删掉，`ui-group.spec.ts` 自己那份接法删掉，打开页面前改调 `plugLocalHost`（它的用例页面会自己重载，不等 `connectHost` 那样的在线）。
- `expectPluggedHostOnline(page)`：插着 host 时等页面的本机 host 连上，`connectHost` 和画布的 `WorkbenchPage.open()` 都用它。连着本机 host 时，新开的内容页签会记下声明那个组件的 host（`hostId`），跟 Mac 客户端一样；不等连上就动手，记不记得上是先后竞争。测试钩子的 `hosts.add` 留着：剪贴板那组用它加第二台远端 host。
- 为什么不在整页重载以后用测试钩子再加一次：界面系统插件要在页面起来时从本机 host 的 `welcome.uiGroup` 拿版本组，测试钩子在页面起好以后才有；跟 Mac 客户端一样从一开始就交，测的才是真的路。

### 考虑过、没选的

- **每个用例文件一台 host**（方案原写法）：见上面「每条用例一台」。
- **签一份带 `role` 的测试总清单**（方案原写法）：总清单条目还没有 `role`（0268 加），这一份也没有用到总清单的用例（不接假市场的测试 host 不拉总清单），写了没人用。第一个要「按总清单的 `role` 列出缺的系统插件」的那份，在这次运行打好的包上现签。
- **把 0265 那几个假插件的各个版本也在开头打好**：它们一条用例一组，整次运行都打要多花几秒，只跑一条画布用例时也得等；照旧按用例现打。

### 留给后面的

| 什么                                                                                                                  | 哪一份                                                               |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 带 `role` 的测试总清单（假市场上发这次运行打的包）                                                                    | 第一个用到的（0267 的「装上缺的系统插件」或画布、侧边栏那一批的 V1） |
| 接假市场的测试 host（插件页、演示卡那几组）：总清单里没列的系统插件 host 会移除，这次运行打的包要发到假市场上一起列着 | 第一个把真界面系统插件放进 `plugins/` 的那份（0269）                 |
| 性能那 3 条（`playwright.perf.config.ts`）改走夹具                                                                    | 0274（画布搬成插件时，V21 要在插件画布上量）                         |

## 验收记录

| 验收标准                                                      | 怎么验的                                                                                                                                                                                           |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 整次运行开头打一次包、用这次运行的钥匙签，worker 里的 host 认 | `packages/testkit/src/node/ui-system-plugins.test.ts`：用 `tests/fixtures/plugins` 的假画布插件打一次，放进两台 host，两台的 `welcome.uiGroup` 都下发它、角色 `canvas`；端到端全量走 `globalSetup` |
| 页面连的 host 都经 `startTestHost`，每条用例一台              | canvas-shell、设置、外观、演示卡、插件页、插件文件、剪贴板、ui-group 都改走它；端到端全量照过                                                                                                      |
| 页面一起来就连着本机 host，重载、新开页面照样在，能拔掉       | `tests/e2e/test-host.spec.ts` 两条                                                                                                                                                                 |
| `ui-group.spec.ts` 6 条照过                                   | 端到端全量                                                                                                                                                                                         |
| canvas-shell 118 条、设置 27 条改走夹具照过                   | 端到端全量；条数见下表                                                                                                                                                                             |
| 演示卡、插件页、插件文件也走同一个接法                        | 端到端全量                                                                                                                                                                                         |
| 合进 alpha 以后照常、5173 无变化                              | 只动测试、测试帮手、`docs/testing.md` 和 lint 配置那一行；`pnpm check:quick` 全过                                                                                                                  |

端到端条数（Chromium，跑一遍）：改之前 207 条，改之后 209 条，多的 2 条是 `tests/e2e/test-host.spec.ts`；`skip`、`fixme` 都是 0。各组改前 → 改后：canvas-shell 118 → 118、settings 27 → 27、storage 32 → 32、plugins 16 → 16、platform-clipboard 6 → 6、appearance 3 → 3、plugin-files 2 → 2、shared-modules 2 → 2、web-entry 1 → 1、test-host 0 → 2。改的时候挂过一条 canvas-shell（`cards.spec.ts` 选卡片类型那条）：连着本机 host 时新开的内容页签记下声明组件的 host（`hostId`），跟 Mac 客户端一样，断言改成带上测试 host 的 id，`WorkbenchPage.open()` 插着 host 时先等它连上。
