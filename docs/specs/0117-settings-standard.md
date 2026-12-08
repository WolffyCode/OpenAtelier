# 0117 设置插件按插件标准做一遍

> **状态：** 已完成
> **分支：** `refactor/settings-standard`

## 背景

插件机制（清单、服务、`ctx.app`、配置、状态、剪贴板、合规检查 `pnpm check:plugins`）已经做完，现有插件逐个按标准做一遍（0115 目录树、0116 文件选择器）。这一份做设置插件（`plugins/settings`：「通用」「外观」「快捷键」「插件」四个系统页签）。

`pnpm check:plugins --verbose` 现在只剩它一条基线：`inject-missing|plugins/settings/src/client/index.ts`，「插件」页签和「快捷键」往右开卡时用了 `ctx.open`，入口的 `inject` 没写。除了这一条，下面「现状审计」对照插件规范（`docs/plugins.md`）逐项再查了一遍「插件封装」和「模型驱动」两层。

## 范围

- 只把设置插件调到合规：审计出不合规的改掉，合规的写明证据、不动。
- 不加新功能、不加新页签、不梳理各页签放哪些设置项（以后另做）。
- 不改 `sdk`、`protocol`、`client-core`、`workbench` 的公开接口；审计里需要动它们的写进「没做的和已知问题」。

## 用户场景

1. 用户打开设置，四个页签照旧：搜「许可」跳到「通用」那一行并亮一下，在「快捷键」速查里点一处往右开它的表，在「插件」里点一个插件往右开详情、开关、重新加载，都跟以前一样。
2. 插件作者拿设置插件当系统插件的例子看：入口 `inject` 写的就是它用到的服务，能被打开到的卡的 `reveal` 写了入参 schema，`pnpm check:plugins` 没有它的存量。

## 现状审计

对照 `docs/plugins.md`、设计里「标准插件」的要求，核的是 `alpha` `bb7b627`。

### 插件封装

| 项目                                                            | 结论                                 | 位置和证据                                                                                                                                                                                                                                                                                                          | 怎么改                                                               |
| --------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 清单                                                            | 合规                                 | `plugins/settings/plugin.json`：`formatVersion`、id、`0.0.0`、名字和说明、图标、`engines.api`、六个组件的类型 id 都以插件 id 开头；`pnpm check:plugins` 不报                                                                                                                                                        | —                                                                    |
| `package.json`                                                  | 合规                                 | 不写 `version`；只依赖 `sdk`、`ui`、`react`，测试另加 `testkit`                                                                                                                                                                                                                                                     | —                                                                    |
| 目录                                                            | **不合规（小）**                     | 没有 `README.md`（插件目录规范里「职责和需求文档入口」）                                                                                                                                                                                                                                                            | 加 `plugins/settings/README.md`：职责、四个页签、相关需求文档        |
| 入口只导出 `inject`、`apply`，不导出 `name`，`apply` 只收 `ctx` | 合规                                 | `src/client/index.ts:28`、`:67`；合规检查的 `export`、`apply-options` 规则不报                                                                                                                                                                                                                                      | —                                                                    |
| 应用级信息走 `ctx.app`                                          | 合规                                 | 版本、接口级别、键盘按哪个系统认在 `apply` 里从 `ctx.app` 取（`src/client/index.ts:68`），交给「通用」和一处快捷键的模型；「插件」页签的模型直接读 `ctx.app`（`models/plugins.ts:133`、`:196`）。两种写法的值都只来自 `ctx.app`，没有入口选项、没有全局                                                             | —                                                                    |
| `inject` 写全：用到什么写什么                                   | **不合规**                           | `models/plugins.ts:167`、`models/shortcuts.ts:77` 用 `ctx.open`，入口 `inject`（`src/client/index.ts:28`）没写；基线 `inject-missing\|plugins/settings/src/client/index.ts`                                                                                                                                         | `inject` 加 `open`；`pnpm check:plugins --lower-baseline` 去掉这一项 |
| 必需服务不按可有可无取                                          | **不合规**                           | 「插件」页签的两个模型用 `ctx.get('config')` 读、订启用配置，没有就当没写（`models/plugins.ts:71`、`:85`）。`config` 在入口 `inject` 里，是必需服务：没有它插件根本不 `apply`，这条分支走不到，还让合规检查看不见这里用了 `config`                                                                                  | 改成 `ctx.config`，删掉兜底                                          |
| 可有可无的服务用 `ctx.get`                                      | 合规                                 | `hosts` 不在 `inject`，「通用」的最老一级、「插件」页签的在线和安全模式用 `ctx.get('hosts')` 取（`models/general.ts:83`、`:150`，`models/plugins.ts:58`、`:84`）。没有到 host 的连接时设置照样能开，只显示没报、不在线（`views/general-view.test.tsx` 有不带 host 的用例），合规范「可有可无的服务不写进 `inject`」 | —                                                                    |
| 不读全局、不碰平台                                              | 合规                                 | 产品源码里没有 `globalThis`、`navigator`、`localStorage`、`navigator.clipboard`（`views/view-testing.tsx` 是测试帮手）；合规检查的 `entry-global`、`browser-storage`、`platform-info`、`clipboard` 不报                                                                                                             | —                                                                    |
| 不写死别的插件的 id，「系统」按角色认                           | 合规                                 | 设置页签登记表按加载器挂的身份分组（`packages/client-core/src/settings/settings-tab-registry.ts:24`）；插件表里的「系统」、能不能停用看 `plugin.role`（`models/plugin-data.ts:79`、`:262`），不看 id；公共层检查不报设置的 id                                                                                       | —                                                                    |
| 登记都在 `apply` 里一次做完，状态不放模块顶层                   | 合规                                 | `src/client/index.ts:67`～`:122`、`src/client/plugins-tab.ts:40`；模块顶层只有 `defineComponent` 的定义，没有可变状态                                                                                                                                                                                               | —                                                                    |
| 改核心配置的权限                                                | 合规                                 | `plugins/bundled.json` 里设置是 `system` 角色，才写得了 `general`、`appearance`、`keybindings`、`plugins`                                                                                                                                                                                                           | —                                                                    |
| 0111 的「插件」页签、「关于」                                   | 合规（除上面的 `ctx.get('config')`） | 插件表只读 `ctx.installedPlugins`（`models/plugins.ts:66`、`:137`），开关、重新加载经它走本机 host；「关于」的版本、通道、接口级别来自 `ctx.app`，最老一级来自本机 host                                                                                                                                             | 见上面那一行                                                         |

### 模型驱动

| 项目                                         | 结论       | 位置和证据                                                                                                                                                                                                                                                                                                        | 怎么改                                                                                                                                        |
| -------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 模型用 `defineModel`，不碰 React、DOM        | 合规       | `src/client/models/` 走核心类型检查面（`models/tsconfig.json`），lint 和 tsc 都过                                                                                                                                                                                                                                 | —                                                                                                                                             |
| 视图只画、不持有业务状态，操作都变成模型命令 | 合规       | 视图里的 `useState` 只有字号框里正在打的字（`views/font-size-stepper.tsx:55`，打完交给 `setFontSize`）；录键时 `document`、`window` 上的监听（`views/shortcut-editor.tsx:60`～`:82`）只把按键派给 `tryKey`、`stop`；改设置、开关插件、往右开卡都是 `model.dispatch`                                               | —                                                                                                                                             |
| 命令都有说明、可见性、风险                   | 合规       | 每条命令都写了 `describe`、`visibility`、`risk`                                                                                                                                                                                                                                                                   | —                                                                                                                                             |
| 改配置的命令标 `privileged`                  | 合规       | 「通用」`setLanguage`、`setStartup`（`models/general.ts:93`、`:100`），「外观」四条（`models/appearance.ts:151`～`:172`），改键四条（`models/shortcut-edit.ts:116`～`:137`），插件开关（`models/plugins.ts:158`、`:211`）；只动界面的展开、收起、往右开是 `read`；重新加载是 `safe`，跟协议 `plugins.reload` 一致 | —                                                                                                                                             |
| 命令的入参 schema                            | **不合规** | 四个能被打开到的模型（「通用」「外观」一处的快捷键、插件详情）共用的 `reveal` 入参是 `z.object({ target: z.unknown(), hints: z.unknown() })`（`models/revealed-row.ts:18`），等于没写；跟 0115 改掉的看文件 `reveal` 是同一类                                                                                     | `reveal` 的入参外层和 `target` 严格，`target` 就是这张卡的 params schema；`hints` 收任何 JSON 值，实现里只认 `{ row }`（照目录树的 `reveal`） |

## 已定的默认

| 默认                                                                                                                                                      | 理由                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inject` 只加 `open`；`hosts` 照旧不写、用 `ctx.get('hosts')`                                                                                             | `open` 是点一项往右开卡要的，没有它这两条命令做不成；`hosts` 没有时设置也能用（只是显示不在线、没报），按规范属于可有可无                                                                |
| 「插件」页签直接用 `ctx.config`，不留没有配置服务时的兜底                                                                                                 | 设置插件的 `inject` 里有 `config`，没有它插件不 `apply`，兜底是走不到的兼容层；测试本来就给内存版配置                                                                                    |
| `reveal` 的声明改成按卡的 params 生成（`revealCommandOf(params)`），四个模型共用；每个模型的 params 起一个名字，`params` 和 `reveal` 的 `target` 用同一个 | 外壳交给 `reveal` 的 `target` 就是这张卡规范化过的 params（`packages/client-core/src/settings/settings-page.ts` 的 `reveal`、`normalizedTarget`），起始卡是 `{}`；同一份 schema 只写一处 |
| `hints` 收任何 JSON 值，认不出的提示收下不动                                                                                                              | 发起方不知道谁会接，提示是建议不是契约；拒掉会让带了别的提示的打开请求连已开着的卡都打不开                                                                                               |
| 插件详情的 `reveal` 照旧不做事                                                                                                                            | 详情卡里没有要亮的行，打开到它就是开到这张卡                                                                                                                                             |
| 「通用」和一处快捷键的模型照旧在 `apply` 里拿 `ctx.app` 的值交给模型工厂，不改成在模型里读 `ctx.app`                                                      | 值都只来自 `ctx.app`，合规；为了统一写法改两处不是这份要做的                                                                                                                             |

## 验收标准

- [x] A1：入口 `inject` 是 `components`、`settingsTabs`、`shortcuts`、`config`、`themes`、`appearance`、`installedPlugins`、`app`、`open`，正好是产品源码用到的必需服务；`pnpm check:plugins --verbose` 不再列设置插件的任何一条（基线和警告都没有），`scripts/plugins-baseline.json` 只少了 `inject-missing|plugins/settings/src/client/index.ts`，别的插件的项不动；经加载器装设置插件的单测里它照常运行。
- [x] A2：「插件」页签的列表卡、详情卡读启用配置、跟着它变都经 `ctx.config`，产品源码里不再有 `ctx.get('config')`；开关、安全模式下按配置显示、配置变了跟着重算的行为不变。
- [x] A3：「通用」「外观」一处的快捷键、插件详情四个模型的 `reveal`：入参外层和 `target` 严格，`target` 跟这张卡的 params 一样（「通用」「外观」是 `{}`，一处的快捷键是 `{ owner }`，详情是 `{ id }`），目标多了字段、少了字段、类型不对、外层多了字段都拒；`hints` 收任何 JSON 值（`null`、`{ line: 3 }`、字符串），不认识的收下、不动，`{ row }` 照旧亮那一行。
- [x] A4：搜一行跳过去亮一下、速查点开一处并亮一条、点插件往右开详情，在真实页面里照旧。
- [x] A5：`plugins/settings/README.md` 写明插件管什么、四个页签和相关需求文档。
- [x] A6：不变的行为照旧：设置插件原有的模型、视图单测，`apps/web` 里装设置插件的单测，`tests/e2e/settings/` 的端到端都过。

## 没做的和已知问题

- **软件的许可写死在「通用」的模型里**：`models/general.ts:72` 的 `LICENSE = 'Apache-2.0'`，跟根 `package.json` 的 `license` 是两份。软件的信息该走 `ctx.app`，但 `ctx.app` 没有许可这一项，加字段要改 `sdk` 的 `AppInfo` 和 `client-core` 的实现（公开接口），不在这一份；由协调方另排。
- `docs/specs/README.md` 里没有需求索引表（只有写法和模板），这一份没有可同步的索引。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `pnpm check:plugins --verbose` 通过，输出里没有 `plugins/settings` 的任何一行；`git diff alpha -- scripts/plugins-baseline.json` 只少了 `inject-missing\|plugins/settings/src/client/index.ts`，`agents` 的三项原样。经加载器装设置插件的单测 `apps/web/src/settings.test.tsx` 全过（插件要等 `open` 就绪才 `apply`，页签都登记上了），其中「「快捷键」一打开是速查：……点一处往右开它的表……（需求 0081）」走的就是 `ctx.open` |
| A2       | 产品源码 `grep "ctx.get('config')" plugins/settings/src` 没有结果；`plugins/settings/src/client/models/plugins.test.ts`「本机 host 是安全模式起的：……显示配置里的值，配置变了跟着翻」「安全模式下点开关：照常经 host 写配置，不乐观更新……」「host 报的状态变了，行跟着变；卡收掉就不再听」，`views/plugins-view.test.tsx`「安全模式：……显示配置里的值」「不兼容的插件：开关显示配置里的值……」等都过                           |
| A3       | `plugins/settings/src/client/models/revealed-row.test.ts` 的「reveal 的入参（需求 0117）」：四个模型各一条「提示收任何 JSON 值，目标就是这张卡的 params」、各一条「目标多了字段、少了字段、写错了都拒；外层多了字段也拒」，加「不认识的提示收下、不动；认识的 { row } 照旧亮那一行」。先写测试：改实现之前四条「都拒」红（旧的 `z.unknown()` 什么都收），改完全过                                                             |
| A4       | 端到端（Chromium）`tests/e2e/settings/appearance-tab.spec.ts`「搜「内容字号」：右边写着现在的值；回车跳到外观页签那一行」、`plugins-tab.spec.ts`「详情：版本、接口级别、会加的东西、用到的服务、来源；点停用按钮停用」（点一行经 `open` 往右开详情）；浏览器单测 `apps/web/src/settings.test.tsx`「按键搜：⌘W、cmd w 都搜到「关页签」，↩ 开到外壳的表、那一条露出来（需求 0081）」「别的插件能打开设置到某一处」              |
| A5       | `plugins/settings/README.md`                                                                                                                                                                                                                                                                                                                                                                                                  |
| A6       | `vitest run plugins/settings apps/web/src/settings.test.tsx` 12 个文件 204 条过；端到端 `tests/e2e/settings/`（Chromium）34 条过；`pnpm check:quick` 在分支上通过（见下）                                                                                                                                                                                                                                                     |

**变异检查**（改坏实现、看对应的测试变红，再改回来）：

| 改坏成                                   | 变红的测试                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `reveal` 的 `target` 不加 `.strict()`    | 四条「目标多了字段……都拒」                                                                           |
| `reveal` 外层不加 `.strict()`            | 四条「目标多了字段……都拒」                                                                           |
| `hints` 只收 `{ row }`                   | 四条「提示收任何 JSON 值」和「不认识的提示收下、不动」                                               |
| `target` 改回 `z.unknown()`              | 四条「目标多了字段……都拒」                                                                           |
| 一处的快捷键的 `reveal` 用空的 params    | 「一处的快捷键」两条、`shortcuts.test.ts`「打开到某一条：那一条亮一下……」                            |
| 入口 `inject` 去掉 `open`                | `pnpm check:plugins` 报 `inject-missing`（`models/plugins.ts:168` 用了 `open`），超过基线 0 处，失败 |
| 「插件」页签不订启用配置                 | `plugins.test.ts` 3 条、`plugins-view.test.tsx` 4 条                                                 |
| 「插件」页签不读启用配置（当都没写停用） | `plugins.test.ts` 3 条、`plugins-view.test.tsx` 6 条                                                 |

**跑过的检查**：每个提交都单独过了 `pnpm typecheck` 和设置插件的单测；`pnpm check:plugins`、`check:engine-name` 过。`pnpm check:quick` 在 04f5d6f 上第一次挂了 2 条，都是 `Frame was detached`（`views/appearance-view.test.tsx`「点一格就存：……」、`views/plugins-view.test.tsx`「点开关：经本机 host 的 plugins.setEnabled，不自己改状态」，挂在点击那一步），当时负载在升（4 → 9）；两个文件单独连跑三遍 45 条全过，重跑快检全过（负载 9～16）。没跑：WebKit 端到端、合并门槛、引擎契约，按分工由协调方跑。
