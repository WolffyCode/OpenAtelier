# 0242 插件机制骨架：运行时装载、待改造插件的名单

> **状态：** 进行中（需求文档已定方向；开写的前提是 K2〔0241〕和 K13a〔demo v1〕都进了集成分支）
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

### 已定的（照方案）

- 名单写死、只减不加，唯一一份 `scripts/lib/pending-plugins.ts`：6 个插件目录，加上依赖它们的测试（`tests/e2e` 里按 import 和打开的卡精确列出，约 20 个用例文件；`tests/desktop` 的 `settings.spec.ts`、`shortcuts.spec.ts`、`window-chrome.spec.ts` 逐个核还用不用；`plugins/engine/contract`；`tests/chain`）。**用例文件不挪、留在原处**。
- 名单接进**脚本本身**：`typecheck`、`lint`、`lint:fix`、`check:duplication` 换成包一层的 `node scripts/typecheck.ts`、`scripts/lint.ts`、`scripts/check-duplication.ts`（门禁、钩子、手动跑走同一处；tsc 没有排除参数，按名单现生成派生配置放 `node_modules/.cache/openatelier/`）；`knip.jsonc` 改成 `knip.config.ts` import 名单放进 `ignore`（开工先验一次「ignore 的文件照样算使用方」，不成回主对话）；vitest、Playwright 配置 import 名单加进 `exclude` / `testIgnore`；引擎在名单里时门禁不排引擎契约测试、`pnpm check:engine` 说「引擎还没改造，跳过」。
- **为什么改门禁规则（硬规则第 9 条）**：长期分支上现有插件不加载、也不能改，可它们的测试、类型检查一跑就红；不排除就过不了门禁，排除又不能留口子让别人借名单躲检查。所以名单只减不加、门禁核名单本身（上面 A8 的两条）。
- 地址、路由、转发照方案第 2.10 节；仓库插件照设计第 12 节（「开发版」靠入口认，不靠变量）。

## 已定的默认

（开工后按推荐定的写进来。）

## 验收记录

| 验收标准 | 怎么验的       |
| -------- | -------------- |
| A1～A10  | （写完代码填） |
