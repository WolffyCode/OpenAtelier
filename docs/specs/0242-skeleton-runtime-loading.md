# 0242 插件机制骨架：运行时装载、待改造插件的名单

> **状态：** 送审中
> **分支：** `feat/skeleton-runtime-loading`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版不再把插件编进软件（《插件机制实现方案》块 D 的 K3，维护者 2026-12-10 确认方案；接口见需求 0238，包和打包见 0241）。现在插件有三条「编进来」的路：页面构建时按 `plugins/bundled.json` 生成的出厂插件表、测试构建的夹具插件表（`apps/web/src/boot/plugin-tables.ts`、`vite.config.ts`），host 打包时编进 `host.js` 的静态表（`apps/host/src/packaged-main.ts`、`packaged-plugins.d.ts`、`packages/host-core/src/plugins/plugin-candidates.ts`），开发 host 从仓库目录直接 `import()` 源码。读的都是第 1 版清单（`packages/sdk/src/plugin-manifest.ts` 的 `readPluginManifest`）。

这份把这三条路换成第二版的一条路：前端部分由页面运行时从 host 同源取（`/plugins/<id>/<版本>/~<代数>/page.js`），后台部分由 host 按版本目录 import（带代数）；开发版另有「仓库插件」（开发入口 watch 构建 `plugins/` 下第 2 版的插件）。同时把第 1 版清单的读法一处不剩地删掉（0238「旧东西由谁删」表第 1、2 行，主对话 2026-12-11 从 K2 挪过来）。

现有 6 个插件（`agent-tree`、`chat`、`chat-renderers`、`engine`、`file-picker`、`files`）还是第 1 版、冻结着不能改，第三、四版才逐个改造。所以这份同时立一份**待改造插件的名单**：名单里的插件和依赖它们的测试，门禁一律跳过；从这份合进集成分支那一刻起，现有插件全部不加载。这是改门禁规则本身，照仓库硬规则第 9 条写明理由（见「设计」）。

## 用户场景

1. 开发者 `pnpm dev:web`：开发 host 把 `plugins/` 下第 2 版清单的插件（K13a 的 demo）watch 构建到开发数据目录，登记成仓库插件；页面经 Vite 把 `/plugins/` 转给开发 host，按代数取到前端部分；改了 demo 的代码，重新构建、换一个代数，页面重新取。
2. 一个插件都没有的开发版、测试构建、空壳版都起得来，控制台没有错误（验收 1 的「起得来」那半）。
3. 页面里的插件跟壳子用同一份 React、sdk（经 0237 的 import map，验收 2）。
4. Mac 客户端从 `openatelier://app/plugins/…` 取前端部分，主进程转给本机 host；端到端测试里 testkit 把页面的 `/plugins/` 转给这条用例的测试 host。地址里的 id、版本带中文、空格、`+` 都取得到（验收 33 的取文件那半）。
5. 有人在长期分支上改了名单里的插件、或者新加一个第 1 版清单的插件：门禁拦下。改造完一个插件，同一个提交里把它和它的测试从名单删掉。

## 验收标准

- [ ] A1：第 1 版清单的读法一处不剩：`PLUGIN_MANIFEST_FORMAT`、`PLUGIN_CATEGORIES`、`PluginCategory`、`MAX_PLUGIN_CATEGORIES`、`RESERVED_MANIFEST_FIELDS`、sdk 的 `CUSTOM_FIELD_PREFIX`、`manifestFieldsSchema`、`PluginManifest`、`readPluginManifest`、`MANIFEST_UPGRADES`、`CONTRIBUTION_KINDS` 和贡献种类表、`RESERVED_PLUGIN_NAMESPACE`、`isReservedPluginId`、`apiCompatibilityOf`、`pluginManifestJsonSchema` 在仓库里 grep 不到（名单里冻结的插件目录除外，它们的 `plugin.json` 原样留着）；运行时（host、页面）、`check:plugins`（在 K13a 认第 2 版的基础上删掉第 1 版那条路）、`new:plugin`、`write:plugin-schema` 和生成的 `packages/sdk/plugin.schema.json` 都是第 2 版。验收记录附 grep 命令和输出。
- [ ] A2：旧的 `pluginsContract`（服务名 `plugins`）、`installed` 话题、`PluginInfo` 一族换成 0238 冻结的 `openatelier.shell/plugins`（`registry` 话题、`reportPageStart` 实现，别的方法回「这一版还没有」）。「编进来」的三条路删净：`plugins/bundled.json`、`packages/sdk/src/bundled-plugins.ts`、页面的出厂插件表虚拟模块、`apps/host/src/packaged-plugins.d.ts` 和打包入口的静态表、`plugin-candidates.ts` 里出厂和打包进 host 的两条路；0238 表里归 K3 的另几行（`PLUGIN_ROLES` 角色表、`PLUGIN_API_LEVEL` / `PLUGIN_API_MIN_LEVEL`、`assertCanProvide` / `CORE_ONLY_SERVICES`）同一次删净。
- [ ] A3：页面按 `pluginFilesBase`（0238 第 8 条冻结的签名）拼地址 `import()` 前端部分，id、版本各自 `encodeURIComponent`；host 按版本目录 `import host.js?gen=<代数>`，共享模块经 `module.registerHooks` 指到 host 那一份。
- [ ] A4：host 的 `/plugins/` 路由只回已登记版本 `files` 表里的文件（装上的取产物清单的 `files`，仓库插件取构建完算的那张），按段解码，拼出的路径必须在那个版本目录下，不回跨源头、不要凭据；别的路径照旧 404。
- [ ] A5：三条同源转发各有一条测试：Mac 客户端主进程、Vite 开发服务器的代理、testkit 端到端的 `page.route`。
- [ ] A6：仓库插件：只有开发入口 `apps/host/src/main.ts` import `repo-plugins.ts`；watch 构建到 `plugins/repo-builds/<id>/<代数>/`，留最近两个代数；`scripts/release/package-checks.ts` 新加一条：正式包、测试包的 `host.js` 里找不到 `repo-plugins.ts` 独有的记号。
- [ ] A7：0 个插件的开发版、测试构建、空壳版起得来，控制台没有错误；K13a 的 demo v1 作为仓库插件在开发 host 里登记、前端部分按地址取得到并 import 成功（K13a 合进来以后验；demo 照新 ctx 写，建卡跑通挪到 K6 验，主对话 2026-12-11 定）；验收 2（页面里插件和壳子同一份 React、sdk）。
- [ ] A8：待改造插件的名单 `scripts/lib/pending-plugins.ts` 一份、只减不加，接进单测、端到端、类型检查、lint、重复代码、未用代码、引擎契约、按改动挑测试（方案块 D 的表）；`check-plugins.ts` 在 K13a（0243）的基础上（K13a 已让它认第 2 版清单：格式号 2 按 `sourceManifestSchema` 核，其余照旧）加名单和两条门禁：名单外出现格式号 1 的插件目录失败；名单里的路径有改动（删除除外）失败，除非同一次改动把它从名单删掉；名单写的路径不存在也失败；正在合进来的是 alpha 时跳过（`mergingRef()`）。两条门禁都有单测。
- [ ] A9：测试夹具（`tests/fixtures/plugins/*`）改成第 2 版，走新的装载。
- [ ] A10：长期分支上 `pnpm check:quick` 全绿；`pnpm test:update-install` 跑一遍（删了打包进 host 的静态表）。

## 设计

### 跟方案、跟 0238 的出入（主对话 2026-12-11 都同意）

1. **内核服务 `openatelier.shell/plugins` 从 K9 挪进 K3**。删了编进页面的插件表以后，页面只能从 host 拿「有哪些插件、什么版本、第几代」，线上的那份是 0238 冻结设计第 1 条的 `registry` 话题。K3 照冻结的写法落整个契约，实现 `registry` 话题和 `reportPageStart`（页面报「起不来」），同一次删掉旧的 `pluginsContract`、`installed` 话题、`pluginInfoSchema` / `PluginInfo`、`pluginChangesSchema` / `PluginChanges`、`installedListSchema`；装、更新、导入、退回、卸载、确认这些方法由 K9 实现，K3 期间 host 回「这一版还没有」的错误。0238「旧东西由谁删」表那一行在这份提交里原处改成 K3。没选的：临时改旧的 `installed` 话题带版本和代数（等于写一份要扔的线上格式）；K3 只做 host 那半（送审时验不了页面取得到）。
2. **K3 只换「代码从哪来」**：照现在装上就起（页面收到注册表就逐个 `import`、`apply`）；按需触发、「`install` 不再全起」落在 K5。
3. **`plugins/` 只删 `bundled.json`**（方案定的），插件目录一个不改；待改造名单只引用路径。
4. **`pluginFilesBase` 回字符串不回 `URL`**：0238 第 8 条冻结的是 `URL | undefined`，可它在 `packages/client-core`，那一层不带 DOM、不带 Node（`tsconfig.core.json`），没有 `URL` 类型。改成回 `<页面的源>/plugins/` 这个字符串，`PageContext` 定成 `{ origin, localHostId }`（提供页面的就是本机 host），文件地址由同一文件的 `pluginFileUrl` 拼；0238 那一行原处改了。

5. **`assertCanProvide` 简化、不删**：0238 表原写 K3 删。运行时经 `ctx.remote.provide` 交的服务名还要拦（安全边界），K3 删 `CORE_ONLY_SERVICES`、把它简化成「只能提供自己名下的服务」，K6 换成按产物清单登记时删；0238 表已改。
6. **`PLUGIN_API_LEVEL`、`PLUGIN_API_MIN_LEVEL` 跟第 1 版读法同一次删**（这份第 ⑤ 步）。`AppInfo.api` 先报页面那一侧的级别，换成两侧的范围归 K5；`app.json` 的 `pluginApi` 用页面那一侧的范围。
7. **`PluginService` 的 `infos`、`setEnabled`、`reload` 删掉**：插件状态在 K9 的 `list` 话题之前只记日志；卡片上「组件没登记」的占位先只说打不开，是哪个插件的、它怎么了等 K9。
8. **两半契约级别 `pluginLinkOf` 作废，K3 删**（连同 `tests/e2e/plugin-link`、它的测试入口）；0238 表加了一行。
9. **K8（0244）先合，接进 host 启动归 K3**：host 先起共用检查，插件起来之前 `preparePluginStore`（`PluginStore.startUp()` → `PluginCatalog.start()` → `removeDelistedSystemPlugins` → `PluginDownloads.sweep`），再读要登记的插件。
10. **删的是出厂表，测试构建的夹具表留着、改成第 2 版**（主对话 2026-12-11 定）：只在 mode=test 构建里有内容，夹具读第 2 版源清单拼注册表的一条，走跟注册表同一个启动函数（`PageLoader` 的 `builtIn`），只是模块按包名 import。夹具代码照旧用现在的 ctx，K5、K6 改 ctx 时一起改。test-settings 不再编进测试构建：它原来一开始停着，只有「插件」页签的用例（进名单、K11 重写）启用它。
11. **host 侧夹具走真实的插件仓路**（主对话定）：测试在起 host 前把夹具的后台部分现构建、直接放进插件仓（`installPluginFixture` / `startHostWithPlugins`），产物清单由帮手照源清单现写、不经录制，host 照真的装载路登记。K3 加、K6 删，换成 `packPluginFixture`；0238 表登记了，帮手文件头写着。
12. **测试入口直接挂服务**（主对话定第 4 条）：示例服务、假对话测的是协议和页面，又要用 `example`、`agents` 这类不归任何插件的名字，测试入口经 `HostOptions.testServices` 挂在根上下文上、按核心算归属；只能经 `@openatelier/host-core/test-services` 的 `testOnlyServices()` 建，正式入口、开发入口传不进来。
13. **空壳包删掉**（主对话定）：插件不编进安装包以后，`package:app --empty-shell` 跟正式包一样；删了这个选项、`publish-beta.yml` 第二次打空壳包那一步和对应断言，「空壳版起得来」由正式包代替。线 3 的 K12 也改 `publish-beta.yml`，谁后合谁解冲突。
14. **`/plugins/` 前缀和代数记号 `~` 归 protocol**（`PLUGIN_FILES_PATH`、`PLUGIN_GENERATION_MARK`）：原来 client-core、host-core 各写一份，三条转发也要用。
15. **第 1 版专用的源码规则跟着删**：入口写法（`inject`/`apply` 的导出）、组件类型对清单、深路径导入、配置分类的写法；深路径跟第 2 版「import type 别的插件的 shared」冲突，能 import 什么由 `check:deps` 管，登记由打包的记录核。存储、剪贴板、平台、入口全局四条跟清单版本无关，留着、也套在第 2 版上。

### 已定的（照方案）

- 名单写死、只减不加，唯一一份 `scripts/lib/pending-plugins.ts`：6 个插件目录，加上依赖它们的测试（`tests/e2e` 里按 import 和打开的卡精确列出，约 20 个用例文件；`tests/desktop` 的 `settings.spec.ts`、`shortcuts.spec.ts`、`window-chrome.spec.ts` 逐个核还用不用；`plugins/engine/contract`；`tests/chain`）。**用例文件不挪、留在原处**。
- 名单接进**脚本本身**：`typecheck`、`lint`、`lint:fix`、`check:duplication` 换成包一层的 `node scripts/typecheck.ts`、`scripts/lint.ts`、`scripts/check-duplication.ts`（门禁、钩子、手动跑走同一处；tsc 没有排除参数，按名单现生成派生配置放 `node_modules/.cache/openatelier/`）；`knip.jsonc` 改成 `knip.config.ts` import 名单放进 `ignore`（开工先验一次「ignore 的文件照样算使用方」，不成回主对话）；vitest、Playwright 配置 import 名单加进 `exclude` / `testIgnore`；引擎在名单里时门禁不排引擎契约测试、`pnpm check:engine` 说「引擎还没改造，跳过」。
- **为什么改门禁规则（硬规则第 9 条）**：长期分支上现有插件不加载、也不能改，可它们的测试、类型检查一跑就红；不排除就过不了门禁，排除又不能留口子让别人借名单躲检查。所以名单只减不加、门禁核名单本身（上面 A8 的两条）。
- 地址、路由、转发照方案第 2.10 节；仓库插件照设计第 12 节（「开发版」靠入口认，不靠变量）。

## 已定的默认

| 默认                                                                                                                                                        | 理由                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 代数从 1 起；仓库插件的代数接着上次构建往上数，重起 host 也换代数                                                                                           | 页面、Node 都按地址缓存模块，重起后同一个代数会拿到旧的                                                  |
| 仓库插件的版本号写 `0.0.0-repo`，构建提交写 `repo`                                                                                                          | 不发布，没有算出来的版本号；地址、插件列表里认得出                                                       |
| 仓库插件种类照清单算：`kind: system` 是系统插件，`openatelier.` 开头是官方，别的是个人                                                                      | 设计第 12 节「免签名，照它清单里写的算」                                                                 |
| 仓库插件构建经 `scripts/plugins/build-repo-plugin.ts` 起子进程，跟打包同一条 `buildProduct`；改了源码去抖 300 毫秒重建、换代登记（`PluginService.replace`） | 开发入口不 import 脚本；构建要 Vite，放子进程里不拖慢 host                                               |
| 安全模式只挡个人插件；系统插件配置里写了停用照常跑                                                                                                          | 设计第 14 节                                                                                             |
| 页面取不到前端部分也报 `load-failed`                                                                                                                        | 跟 import 失败是一回事，页面只关心起没起来                                                               |
| `welcome.pluginApi` 报页面那一侧的范围                                                                                                                      | 连上来的是页面；协议 2 的帧（K15）再改                                                                   |
| host 的共享模块经 `module.registerHooks` 换成现生成的转发模块，只认版本目录里的代码（含真实路径），React 一家和 ui 不给                                     | 打包好的 host 把这些模块编进了 host.js，按名字解析不到；转发保证插件跟 host 同一份                       |
| vitest 的 Node 项目让 `?gen=` 结尾的模块走 Node 原生加载                                                                                                    | 走 Vitest 自己的加载器时模块钩子接不到，测不到真的装载路                                                 |
| 测试构建里夹具的版本号写 `0.0.0-alpha`                                                                                                                      | 版本号要合 `<三段>-<通道>`                                                                               |
| 待改造名单整目录都冻结的写目录，别的写文件                                                                                                                  | 跟逐个列文件一样精确，挑测试、端到端忽略按目录认                                                         |
| knip 的 `ignore` 把整份名单拼成一个 glob                                                                                                                    | 分开写时名单里本来没问题的条目会被提示「多余」，检查把提示当错误；冻结的文件改不了，它们的问题只随别处变 |
| 「插件」页签标题不改                                                                                                                                        | 页签由 K11 重写                                                                                          |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `git grep -nE "PLUGIN_MANIFEST_FORMAT\|PLUGIN_CATEGORIES\|PluginCategory\|MAX_PLUGIN_CATEGORIES\|RESERVED_MANIFEST_FIELDS\|manifestFieldsSchema\|PluginManifest\b\|readPluginManifest\|MANIFEST_UPGRADES\|CONTRIBUTION_KINDS\|RESERVED_PLUGIN_NAMESPACE\|isReservedPluginId\|apiCompatibilityOf\|pluginManifestJsonSchema\|PLUGIN_API_LEVEL\b\|PLUGIN_API_MIN_LEVEL" -- ':!docs' ':!plugins/agent-tree' ':!plugins/chat' ':!plugins/chat-renderers' ':!plugins/engine' ':!plugins/file-picker' ':!plugins/files'` 一条都没有；`packages/sdk/src/plugin-schema.test.ts`（plugin.schema.json 跟第 2 版源清单一致）；`scripts/new-plugin.test.ts`（生成第 2 版骨架、合规检查过） |
| A2       | `pnpm typecheck` 过；`plugins/bundled.json`、`apps/host/src/packaged-plugins.d.ts`、`apps/web/src/boot/plugin-tables.ts` 的出厂表、`scripts/release/bundles.ts` 的静态表都没了；`scripts/release/bundles.test.ts`「打包入口打出的 host.js 不编进任何插件」                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A3       | `packages/host-core/src/plugins/plugin-service.test.ts`「共享模块」（版本目录里的代码拿到 host 那一份 zod、cordis、sdk，React 解析不到）、「地址带代数」；`packages/client-core/src/plugins/page-loader.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A4       | `packages/host-core/src/plugins/plugin-files-route.test.ts`；`tests/e2e/plugin-files.spec.ts`（登记着的文件取得到，别的代数、没登记的 404）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A5       | Mac 主进程：`apps/desktop/src/app-protocol.test.ts`；Vite：`apps/web/build.test.ts`「开发服务器把 /plugins/ 原样转给开发 host」；testkit：`tests/e2e/plugin-files.spec.ts`。三条都核了中文、空格、`+` 原样转                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A6       | `scripts/release/package-checks.test.ts`「仓库插件这条路不进任何包」、`bundles.test.ts` 真打 host.js 核记号；手动 `node scripts/plugins/build-repo-plugin.ts plugins/demo-service --out <目录>` 0.4 秒出 host.js、shared.js、产物清单                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A7       | 0 个插件：`tests/e2e/web-entry.spec.ts`（测试构建，控制台没有错误）、`apps/web/build.test.ts`（正式构建一个插件都不编进来）；demo 作为仓库插件登记、取得到见 A6，建卡跑通挪到 K6；同一份 React、sdk：`tests/e2e/shared-modules.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| A8       | `scripts/check-plugins.test.ts`「待改造插件的名单」六条、`scripts/check-plugins-cli.test.ts`「改了名单里的文件就失败」；名单 2026-12-11 在集成分支上实跑全量端到端（163 过）定的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A9       | 三个夹具改第 2 版清单，`pnpm check:plugins` 过；`apps/host/src/plugins.test.ts`、`state.test.ts`、`config-service.test.ts` 的夹具走插件仓装、host 照真的装载路登记                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A10      | `pnpm check:quick`；`pnpm test:update-install`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
