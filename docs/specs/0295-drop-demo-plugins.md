# 0295 删掉演示插件，测试改用夹具

> **状态：** 已完成
> **分支：** `chore/drop-demo-plugins`

## 背景

`plugins/demo-card`（官方插件，演示卡）和 `plugins/demo-service`（冒充系统插件的演示服务）是第二版插件机制时拿来验机制的（需求 0243）。机制有了真插件（设置），维护者定：所有东西都走标准插件机制，演示插件没用了，**直接删**，不挪进 `uninstalled-plugins/`（那里只放等重做的第 1 版插件）。

可是机制的测试拿它们当样板：

- 约 12 个文件把它们的源码现打成包，测装、更新、退回、卸载、本地导入、服务、扩展点、触发、起不来；
- 约 50 个单测只拿它们的名字当样例数据；
- 四个夹具（greeter-new、greeter-plain、greeter-takes、badge）插在它们开的两个口子上。

它们提供的几样能力，现有夹具都没有：一个系统插件带后台服务、话题、配置和主机侧的 `provider` 口子（`takeover: declared`）；一个官方插件带卡片种类、页面侧的口子，还要前一个的服务。所以删之前要先有能顶上的夹具，覆盖不能丢，不许删用例凑过。

## 用户场景

1. 你打开软件：仓库里、安装包里都没有演示卡和演示服务，开发 host 也不再构建它们。
2. 写插件机制测试的人：要一个系统插件带服务和口子、一个官方插件带卡片和口子时，用 `tests/fixtures/plugins/` 下的两个回声夹具，testkit 的 `PLUGIN_SOURCES.echoService`、`echoCard` 和 `ECHO_SERVICE_V2` 这一组版本覆盖。
3. 发版流水线照常跑：两个演示插件的起点标签和发过的版本还在远端，目录没了就不出发布单元，不报错。

## 验收标准

- [x] `plugins/demo-card`、`plugins/demo-service` 用 `git rm` 删掉，锁文件里两个 importer 跟着没了。
- [x] 新加两个夹具，原来拿演示插件测的用例一条不少，都改用它们跑过（打包里装插件那一段除外，见验收记录）。
- [x] 只拿名字当样例的单测换成新夹具的 id、服务名、口子名；除了下面「没改的」，仓库里（`docs/specs/` 以外）不再提到演示插件。
- [x] testkit 的版本覆盖改名 `echo-versions.ts`，锚点照新夹具的原文；卡 v2 的后台部分挪进夹具的 `testing/v2/`，knip 入口跟着改。
- [x] 发版流水线：目录删了、起点标签和发过的 release 都还在时，plan 里没有它、不报错，有单测钉着。
- [x] 文档（`docs/plugins.md`、`docs/releasing.md`、`docs/testing.md`、撤回工作流的示例）里的例子换成还在的东西。

## 设计

### 两个夹具

| 夹具                                    | id                           | 种类               | 有什么                                                                                                                                                                        |
| --------------------------------------- | ---------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/fixtures/plugins/test-echo`      | `openatelier.test-echo`      | `kind: system`     | 回声服务 `openatelier.test-echo/echo`（方法 `echo`、话题 `ticks`）；配置 `pretendNoEcho`（假装这台主机没有回声）；主机侧口子 `openatelier.test-echo/greeters`，自己插 `plain` |
| `tests/fixtures/plugins/test-echo-card` | `openatelier.test-echo-card` | 官方插件（要签名） | 卡片种类和组件 `openatelier.test-echo-card/card`；页面侧口子 `openatelier.test-echo-card/badges`，自己插「点」；要回声服务 1.0                                                |

- 名字「回声服务」「回声卡」，包名 `@openatelier/plugin-test-echo`、`@openatelier/plugin-test-echo-card`，描述写明只在测试里打包。系统插件放在夹具目录下，先例是 `openatelier.test-canvas`。
- **目录名跟 id 的名字段一样**（`test-echo`、`test-echo-card`）：`check:plugins` 要求目录名就是 id 里点后面那段，所以不能叫 `echo-service`、`echo-card`。
- 内容照演示插件，留下的都有测试在用：卡上的输入框和发送、服务状态、`ticks`、徽章、只在内存里的起来时间和计数（判断模型重没重建）、「这台主机没这项能力」、没带 `hostId` 时的「关掉重开」；服务的 `by`、`version`、`startedAt`。
- 是新文件，不是 `git mv`：先一个提交加夹具、把测试改过去（演示插件还在、没人用），再一个提交 `git rm` 演示插件。
- 插口子的四个夹具（greeter-new、greeter-plain、greeter-takes、badge）的 `requires.extensionPoints`、`devDependencies`、`import type` 改成新夹具的。

### testkit

- `demo-versions.ts` 改名 `echo-versions.ts`：`ECHO_SERVICE_V2`、`ECHO_SERVICE_V3`、`ECHO_CARD_V2`、`ECHO_CARD_V3`、`ECHO_CARD_PAGE_CRASH`，`RECORDING_VERSION` 不变；锚点照新夹具的原文（文案键 `echoCard`、视图文件 `echo-card-view.tsx`）。
- 卡 v2 的后台部分 `tests/fixtures/plugins/test-echo-card/testing/v2/src/host/index.ts`，仍只由覆盖按路径拷进现打的包；knip 那条入口改成这个夹具。
- `PLUGIN_SOURCES.demoService`、`demoCard` 换成 `echoService`、`echoCard`，指向夹具目录。
- host-core 的 `demo-packages.test.ts`、`demo-versions.test.ts` 改名 `echo-packages.test.ts`、`echo-versions.test.ts`；端到端 `tests/e2e/plugins/demo-card*.ts` 改名 `echo-card*.ts`，帮手 `withDemoHost` 等改成 `withEchoHost` 这一组。

### 发版流水线（删了目录，起点标签还在）

- plan 只按仓库 `plugins/` 下现有的目录逐个找起点标签（`scripts/release/plugin-plan.ts` 的 `planPlugins` → `listRepositoryPlugins`）：目录删了，这个插件就不出发布单元，起点标签不会被读到。
- 总清单只从 GitHub 上已发布的 release 和 `withdrawn/` 标签算（`index-release.ts`、`release-index.ts`、`plugin-entries.ts`），不读插件目录：两个演示插件发过的四个版本都撤回了，照旧记在总清单的撤回记录里，跟目录在不在无关。
- 打包脚本只认 `plugins/settings` 和画布这类带 `uiRole` 的系统插件，没有按演示插件写死的特例。
- 新加单测 `plugin-plan.test.ts`「插件目录删了，起点标签和发过的 release 都还在：不在 plan 里、不报错」钉住第一条。
- 发版用的那几个测试（`plugin-release.test.ts`）原来把 `plugins/demo-*` 拷进临时仓库，现在把两个夹具拷进临时仓库的 `plugins/` 下，流程一样。

### 远端的标签（不删，等维护者定）

远端还有这 10 个标签（任务书说 14 个，`git ls-remote --tags` 实际是 10 个），对应的 GitHub release 也还在，这一份**不动**：

- 起点：`major/openatelier.demo-card@0`、`major/openatelier.demo-service@0`
- 发过的版本：`plugin-openatelier.demo-card-v0.0.0-beta`、`plugin-openatelier.demo-card-v0.0.1-beta`、`plugin-openatelier.demo-service-v0.0.0-beta`、`plugin-openatelier.demo-service-v0.0.1-beta`
- 撤回记号：`withdrawn/plugin-openatelier.demo-card-v0.0.0-beta`、`withdrawn/plugin-openatelier.demo-card-v0.0.1-beta`、`withdrawn/plugin-openatelier.demo-service-v0.0.0-beta`、`withdrawn/plugin-openatelier.demo-service-v0.0.1-beta`

要删的话：起点标签删了不影响什么（目录已经没了）；四个版本的 release 和它们的撤回记号要一起删，否则总清单下次重算时撤回记录里还有它们、release 却没了。删不删由维护者定。

### 没改的

- `docs/specs/` 下的旧需求文档是历史，不改。
- `uninstalled-plugins/` 不维护，不改。
- 跟演示插件无关、只是样例名里带 demo 的（`alice.demo`、契约名 `demo`、`demo.mp4`、`openatelier.demo-official`、`plugins/demo` 这类分支检查样例），照旧。
- `alice.demo-backend`（两半对接、状态、剪贴板的示例夹具）不是演示插件，不动。

## 批合时要注意的

画布那一批（`feat/ui-*`，叠在 43488567 上）也用到演示插件，跟这一份撞的地方：

- **改了被删的文件**：0274 的 f2f10dcd、e239af5b 改了 `plugins/demo-card` 的 `plugin.json`（卡片种类从 `contributes.cardTypes` 挪到 `contributes.extensions["openatelier.canvas/card-types"]`，`requires.extensionPoints` 加上画布的口子）、`components.ts`（删 `defineCardType` 那一份）、`client/index.ts`（不再 `ctx.cardTypes.register`）、`demo-card-view.tsx`（`HostId` 从 sdk 拿）。合的时候这几处要照样改到 `tests/fixtures/plugins/test-echo-card` 里，演示卡那边接受删除。
- **改了被改名的文件**：`packages/testkit/src/node/demo-versions.ts`（卡 v2 覆盖改读画布口子里的卡片种类）要改到 `echo-versions.ts` 的 `ECHO_CARD_V2`。
- **新加的引用**：那一批新写的测试、文档里提到演示插件的（`scripts/plugins/product-manifest.test.ts`、`packages/protocol/src/plugins.test.ts`、`frames.test.ts`、`apps/host/src/local-import.test.ts`、`plugin-operations.test.ts`、`scripts/release/plugin-package-e2e.ts`、`docs/plugins.md`、`docs/testing.md`），照这一份的对照换成新夹具的名字；`PLUGIN_SOURCES` 里它新加的 `canvas`、`settings`、`sidebar`、`sidebarButtons` 跟这一份的 `echoService`、`echoCard` 并在一起。
- 两边都改了的文件还有 testkit 的 `index.ts`、`plugin-fixtures.ts`、设置插件的三个插件页单测、`tests/e2e/settings/plugins-tab.spec.ts`、`tests/e2e/safe-mode/safe-mode.spec.ts`、`pnpm-lock.yaml`，冲突按两边都要的合。
- **合进来以后必须重跑 `pnpm test:plugin-package`**：这一份跑它时挂在用到夹具之前（见验收记录），「打包应用里从市场装回声卡、前端部分经 `openatelier://app/plugins/…` 取到、回声回来」那一段没验到。0289 的 f95ba8ae 让这份脚本带上画布、侧边栏、设置三个种子，那一批合进来以后重跑一次，把这一段补验上；脚本里的名字合的时候照上一条换成回声夹具。这一份已把脚本里找设置页的那一处改成 0271 以后的名字（左栏「设置的目录」里的「界面插件」），f95ba8ae 那边要是也改了这一处，合的时候留这一份的写法；后面几步（市场那一页、装、回画布）的按钮名这一趟没跑到，重跑时一起核。
- 开发 host 的数据目录（`~/.openatelier-dev`）里以前构建的 `plugins/repo-builds/openatelier.demo-*` 不会自己清掉，留着不影响什么（仓库里没有这两个目录，开发 host 不再登记它们）。

## 留给后面的

- 远端 10 个标签和 4 个 release 删不删（见上面「远端的标签」）。
- 画布那一批合进来以后重跑 `pnpm test:plugin-package`，补验打包应用里从市场装回声卡那一段。

## 验收记录

| 验收标准     | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 删掉演示插件 | `git rm` 两个目录，`pnpm install` 后锁文件里没有 `plugins/demo-*`；`pnpm check:plugins` 过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 覆盖不丢     | 用例只改名字、不删：真 host 的 `apps/host/src/{activation,local-import,plugin-operations,services}.test.ts` 现打新夹具全过；`packages/host-core/src/plugins/package/echo-{packages,versions}.test.ts` 打包、版本覆盖过类型检查；端到端 `tests/e2e/plugins/echo-card*.spec.ts`、`tests/e2e/settings/plugins-tab.spec.ts`、安全模式组见下                                                                                                                                                                                                                                                                                                          |
| 样例名字     | `rg "demo-card\|demo-service\|演示卡\|演示服务"`（除 `docs/specs/`、`uninstalled-plugins/`）没有结果；排序跟着名字变的三条（id 排序、按名字排的插件页）改了期望                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| testkit 改名 | `pnpm typecheck` 过；`echo-versions.test.ts` 把盖好的 v2、v3 过一遍 tsc 再打包                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 发版流水线   | `scripts/release/plugin-plan.test.ts`「插件目录删了，起点标签和发过的 release 都还在：不在 plan 里、不报错」；`plugin-release.test.ts` 用夹具照流水线走一遍                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 打包里装插件 | **没验完**。`pnpm test:plugin-package` 在分支上跑了一次：打测试包、两个回声夹具签好发到假市场、「空画布写还没有装插件」「空白卡写还没有插件提供卡片」都过；挂在下一步「去装插件打开设置的『插件』页签」，等不到设置页签，截图是安全模式页「「设置」插件打不开」。原因跟这一份无关：alpha 上这份脚本打的测试包不带种子（`seeds: 'without'`），0269 起设置是插件，没种子就没有设置，「去装插件」只能进安全模式页，alpha 上本来就这样；0289 的 f95ba8ae 修它。没验到的是后面「在市场里装回声卡、装进带中文和空格的插件仓、前端部分从 `openatelier://app/plugins/…` 取到、回声回来」那一段，要在画布那一批合进来以后重跑补上（见「批合时要注意的」） |
| 文档         | 例子换成 `tests/fixtures/plugins/test-echo*`、`major/openatelier.settings@0`、`plugin-openatelier.settings-v0.2.0-beta`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
