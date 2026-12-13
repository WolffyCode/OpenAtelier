# 目录和依赖

本文讲仓库怎么分目录、每个包管什么、哪些代码不能碰哪些平台、包之间谁能依赖谁。插件怎么写、能注册到哪些位置见 [plugins.md](plugins.md)。

## 一句话架构

每台电脑跑一个后台服务 host（Node + cordis，内部用一个内嵌的引擎跑 agent；第 1 版的引擎插件已卸载，按新实现重做中，需求 0253）。Mac 客户端、浏览器页面，以及以后的手机端，都只通过我们自己的协议连 host。界面只支持 Chromium 内核：Mac 客户端是 Electron，浏览器页面只认 Chromium 内核的浏览器（[decisions/0004](decisions/0004-chromium-only.md)）。界面是一张卡片画布，每个卡片组件都是一个标准模型加一个只负责画的视图；卡片全部由插件提供，一个插件有前端、后台两半。

## 目录

```text
OpenAtelier/
├── apps/                 入口：每个入口只负责启动、提供本平台的能力、装配核心
│   ├── host/             后台服务：host 进程的入口；正式包里由 Mac 客户端拉起，开发和测试时直接运行它
│   ├── desktop/          Mac 客户端：Electron 主进程、preload、打包；以后用同一份代码出 Windows 包
│   ├── web/              浏览器端：浏览器版的平台能力，装配 workbench
│   ├── cli/              命令行 openatelier：V6 之前只有 -h，其余命令在 V6
│   └── mobile/           给手机端预留，现在只有 README
├── packages/             公共核心
│   ├── protocol/         协议的 schema 和类型（唯一定义）
│   ├── config/           配置的声明、按项校验、带注释的配置文件按项改写
│   ├── sdk/              插件和卡片作者用的公开 API
│   ├── client-core/      客户端核心：连接、模型运行时、画布和卡片模型、打开路由；不依赖 React 和 DOM
│   ├── ui/               基础控件、主题、设置界面件等共用组件
│   ├── workbench/        桌面和浏览器共用的界面：画布外壳、卡片视图的装配
│   ├── host-core/        host 运行时
│   └── testkit/          假服务、模型和组件的测试工具；src/node/ 是只在 Node 里跑的半边（假 host、起 host 进程和收发协议帧的工具）
├── plugins/              每个插件一个包，见下文「插件的结构」
├── uninstalled-plugins/  卸载了的第 1 版插件和只为它们存在的壳子代码，留作重做时参考，不维护、不参与检查（见目录里的 README）
├── vendor/cordis/        复制进来的 cordis 源码，见 vendor/README.md
├── tests/
│   ├── e2e/              跨插件的浏览器端到端测试
│   ├── desktop/          Mac 客户端的测试
│   └── fixtures/plugins/ 示例第三方插件（测试用）
├── scripts/              检查脚本和自定义 lint 规则
└── docs/                 文档；需求文档在 docs/specs/
```

现在大部分包只有 `package.json`、`tsconfig.json` 和 README：依赖已经按预计用途装好，代码由后续的需求填进来。

命令行在 V1～V5 只认 `openatelier -h`：打印版本和用法，说明其余功能在 V6；带别的参数一律报错退出（退出码 2），不做任何事。所以它不依赖任何内部包。

## 插件的结构

```text
plugins/<名字>/
├── plugin.json           清单：id、版本、要第几级插件接口、贡献了哪些组件（见 plugins.md）
├── package.json          包名 @openatelier/plugin-<名字>；不写 version
├── src/
│   ├── host/             后台半，跑在 host 进程里
│   ├── client/           前端半：index.ts 只导出 apply
│   │   ├── models/       模型：状态和命令，不依赖 React，不碰 DOM
│   │   └── views/        视图：只负责画
│   └── shared/           前后两半之间的契约，两边都要能用
├── e2e/                  这个插件的浏览器端到端测试
└── i18n/                 界面文案的字典
```

插件只建它用得到的几块，比如只有后台半的插件就没有 `client/`。插件不编进软件：host 从插件仓装，页面从本机 host 同源取（见 [plugins.md 的「插件怎么装上」](plugins.md#插件怎么装上)）。

## 类型检查面

同一个仓库里的代码跑在三种环境里，TypeScript 按环境分成几个程序分别检查，每个程序只带它那个环境有的类型：

| 程序                   | 包含                                                                                                     | 带的类型                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `tsconfig.core.json`   | `protocol`、`config`、`sdk`、`client-core`，插件的 `shared/` 和 `client/models/`                         | 只有 ES2024，没有 DOM、没有 Node |
| `tsconfig.client.json` | `ui`、`workbench`、`testkit`（`src/node/` 除外）、`apps/web`，插件的 `client/` 和 `i18n/`                | 加上 DOM、JSX 和 Vite 的类型     |
| `tsconfig.host.json`   | `host-core`、`apps/host`、`apps/cli`、`apps/desktop`，插件和示例插件的 `host/`，`testkit` 的 `src/node/` | 加上 Node                        |
| `tsconfig.json`        | 仓库脚本、各处的工具配置、`apps/web` 的构建检查                                                          | 加上 Node                        |
| `tsconfig.e2e.json`    | 端到端测试（`tests/e2e`、`tests/desktop`、插件的 `e2e/`）                                                | 加上 Node 和 DOM                 |

为什么这样分：

- **核心代码要能在任何地方跑。** 纯逻辑以后还要给手机端用，所以核心程序里根本没有 DOM 和 Node 的类型，用到了就是类型错误；lint 再补上一道，禁止导入 `node:*` 和 React。
- **端到端测试两边都碰。** 测试本身跑在 Node 里，`page.evaluate` 的回调跑在浏览器里，所以它这个程序 Node 和 DOM 的类型都有。
- **host 和客户端不能放进同一个程序。** 一边只有 Node 的类型，一边只有 DOM 的类型，放在一起就查不出「页面用了 Node」「host 用了 DOM」。

`tests/fixtures/plugins/` 下的示例插件按正式插件的目录归到同样的程序里，不归 `tsconfig.json`。

每个目录下的 `tsconfig.json` 继承它所属的那个程序，给编辑器和 lint 的类型感知规则用；`pnpm typecheck` 按上表逐个检查。

## 依赖方向

包之间只能往下依赖，跨包一律用包名导入，不用相对路径跨进别的包。规则写在 `scripts/check-dependencies.ts` 里，以那里为准，`pnpm check` 会检查：

| 包                                                | 可以依赖的内部包                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| `protocol`                                        | 无                                                                             |
| `config`                                          | `protocol`                                                                     |
| `sdk`                                             | `protocol`、`config`                                                           |
| `client-core`                                     | `protocol`、`config`、`sdk`                                                    |
| `ui`                                              | `protocol`、`sdk`                                                              |
| `workbench`                                       | `protocol`、`config`、`sdk`、`client-core`、`ui`；测试里还用 `testkit`         |
| `testkit`                                         | `protocol`、`config`、`sdk`、`client-core`、`workbench`                        |
| `host-core`                                       | `protocol`、`config`、`sdk`                                                    |
| 插件（含 `tests/fixtures/plugins/` 下的示例插件） | `sdk`、`ui`、`testkit`；别的插件只许写进 `devDependencies`、只许 `import type` |
| 入口（`apps/*`）                                  | 所有公共包和插件；`desktop` 还能依赖 `web`、`host`                             |

另外几条：

- cordis 只有 `sdk`、`client-core`、`host-core`、`testkit` 能直接依赖，插件经 `sdk` 拿；`apps/web` 是共享模块的提供方，也直接依赖它（[specs/0237](specs/0237-skeleton-import-map.md)）。
- Electron 只能出现在 `apps/desktop`。
- `protocol`、`config`、`client-core`、`host-core`、`apps/host`、`apps/cli` 不依赖 React。`ui` 带 React，但子路径 `@openatelier/ui/update-text` 给 Mac 主进程用：依赖门禁从这个入口顺着 import 走完，碰到 `.tsx` 或带 React 的包就报（需求 0288）。
- 内部包之间的依赖写 `workspace:*`；Electron 的版本写死。
- `workbench` 里画布那几个目录（`canvas/`、`canvases/`、`card/`、`drag/`、`links/`，不算测试）对内核只许 import `shell-service.ts`、`prefs.ts`，外加浮岛里画画布那几格的 slot（`island/canvas-island-controls.tsx`，0276 去掉；它自己也照这条查，另外只许浮岛的 slot 和样式），别的都经内核服务（[specs/0273](specs/0273-ui-canvas-prepare.md)）。
- 插件用别的插件发布的契约（服务契约、扩展点契约）：把那个插件写进 `devDependencies`，只用 `import type` / `export type` 拿类型，打包时擦掉；值导入、副作用导入、`export *`、动态 `import()` 一律不行（类型位置的 `import('…')` 可以），来源不是写死地址的动态 `import()` 也不行，运行时只经服务中介和扩展点（[specs/0243](specs/0243-skeleton-demos.md)）。

## 画布外壳和卡片

需求和设计在 [specs/0002-canvas-shell.md](specs/0002-canvas-shell.md)，这里只说代码在哪。

| 包            | 放什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sdk`         | 卡片协议：`defineModel`、`defineComponent`、`defineCardType`、`defineMessages`，登记表 `ctx.components`、`ctx.cardTypes` 的接口，客户端文字剪贴板 `ctx.clipboard` 的接口和失败码（需求 0113），打开服务 `ctx.open`、到各台 host 的连接 `ctx.hosts`（连同调用代理 `ctx.fs`），转导出 `z` 和 `Context`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `client-core` | 模型运行时（建在 cordis 上；页签、设置里的卡的模型由内核的组件宿主 `ComponentHost` 按 id 建、管一生，需求 0273）、登记表的实现、画布列表和画布两个模型、摆放规则、工作台运行时 `startWorkbench`；`ctx.hosts` 的实现 `HostsService`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ui`          | `webView()`、`useModelState()`、`useText()`、图标、主题 token、基础控件；通用的指针拖动（`beginPointerDrag`）、外壳动效的缓动和「减少动态效果」、元素尺寸（`useElementSize`）、从贴边那一条弹出的东西怎么摆、怎么长出来和缩回去（`edge-popover.ts`、`use-edge-popover.ts`，需求 0263）；软件更新的文案和规则（`app-update/update-text.ts`，不带 React 的子路径 `@openatelier/ui/update-text`，Mac 主进程也引，需求 0288）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `workbench`   | 界面：画布列表、画布、卡片框、标题栏、页签条、拖动和缩放、菜单、确认框、提示。按主人分开（需求 0263）：内核（`overlay/`、`component-host/`、`shortcuts/`、`window-chrome/`、`persistence/`、根上的 `shell-service.ts`、`prefs.ts`、`workbench-context.ts`、`workbench-providers.tsx`）、画布（`canvas/`、`canvases/`、`card/`、`drag/`、`links/`）、浮岛（`island/`）、设置（`settings/`）；三个主人之间不互相 import，各有自己的界面状态和只含自己那几样的运行时，要别人的经内核页面侧的服务（`useShellService(契约)`，需求 0264：开菜单和提示经弹层，浮岛占的那块登记进避让区，设置经设置入口，命令按主人登记进命令登记表），本机偏好经内核的 `prefs`。画布那几个目录对内核只许 import `shell-service.ts`、`prefs.ts`（需求 0273，`pnpm check:deps` 守着）：页签的模型由内核的组件宿主建（`runtime.componentHost`，页签的位置还在画布状态里），画内容、存储状态、报错、红绿灯、按键分发都经内核服务，画布自己的文案在 `canvas/canvas-messages.ts`。还没理开的几处列在 [specs/0263](specs/0263-ui-split-shared-state.md)、[specs/0264](specs/0264-ui-shell-page-services.md) 和 [specs/0273](specs/0273-ui-canvas-prepare.md) |
| `testkit`     | 测试钩子的接口（页面上的 `globalThis.openatelierTest`）、给插件作者测模型用的 `createTestModel`、读出模型每条命令风险的 `commandRisksOf`（风险表测试用）；Node 半边 `@openatelier/testkit/node` 是起 host 进程、收发协议帧这些只在 Node 里跑的帮手；`@openatelier/testkit/dom` 是只在浏览器单测里用、要碰页面的帮手，比如按外观配置贴令牌的 `pasteTestAppearance`（需求 0164），不进主入口是因为模型的测试也导入主入口、核心类型检查面没有 DOM；`@openatelier/testkit/page` 是系统插件的界面单测夹具（`startTestPage`，需求 0284），起内核页面用的是 `@openatelier/workbench/testing`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `apps/web`    | 装配：建 cordis 根、启动工作台、渲染界面；`src/clipboard.ts` 提供浏览器和 Mac 渲染进程共用的剪贴板适配及能力探测；测试构建装契约夹具；开发模式和测试构建挂测试钩子；共享模块（`sdk` 的 `SHARED_MODULES`、`APP_SHARED_MODULES`）由壳子提供：`src/boot/import-map.ts` 的规则加 `vite.config.ts`，正式构建把它们单独构建进产物的 `shared/`、页面自己的代码也经 `<head>` 里的 import map 取，开发模式给每个一个虚拟入口，两边打进同一个模块就构建失败（[specs/0237](specs/0237-skeleton-import-map.md)）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

画布外壳里没有任何跟具体卡片有关的代码：卡片都由插件经 `ctx.components`、`ctx.cardTypes` 登记进来。

## 设置

需求和设计在 [specs/0048-settings-shell.md](specs/0048-settings-shell.md)、[specs/0270-ui-settings-registry.md](specs/0270-ui-settings-registry.md)，这里只说代码在哪。

| 包                 | 放什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins/settings` | 设置是界面系统插件（需求 0269、0270）：`src/client/settings-plugin.ts` 的 `startSettings` 拿内核门面、建登记表（`registry/settings-registry.ts`：设置自己的页和节，加上插件清单 `settingsTabs` 里的，经插件表门面读、再核一次谁能挂在哪）和设置页（`registry/settings-page.ts`：每页一串层），登记设置自己的六页（通用、外观、快捷键、关于、概览、界面插件，需求 0288 加了关于、概览）和它们的组件、提供设置入口契约、开着时挂进面板层；设置自己的页 id、开放给系统插件的页在 `registry/settings-definitions.ts`；`page/` 是设置页、面板、左栏、目录条、层、总览页、搜索、返回的按键和手势；设置自己的页在 `system-tabs.ts`，模型在 `models/`（按纯逻辑检查），视图在 `views/`，「界面插件」页单独在 `plugins-tab.ts`；改键的规则在 `models/shortcut-rules.ts`；「界面插件」的两页、卡、详情、步骤卡、确认那一步要画什么都是 `models/plugin-*.ts` 里的纯函数算好的，视图只按字段画、只发命令，数据和操作都经插件表和市场门面 `plugin-market` |
| `sdk`              | 设置入口契约 `settingsEntryContract` 和不带 React 的帮手（`settings-entry-access.ts`：提供方不在时开安全模式页、设置还在起时先等它）；组件 `opens` 里的 `next`（在设置里往下开一层，只在设置里有效）；主机门面 `hostsContract`（设置的主机组页看本机连没连着；「主机 › 概览」读握手报的版本、数据目录，在访达中显示数据目录，需求 0288）；诊断信息 `diagnosticsOf`（安全模式页和「主机 › 概览」拷的同一份）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ui`               | `settings-parts.tsx`：画设置用的零件（标题、小节、一行设置、列表、开关、下拉框、提示条），和列表用来标出当前项的 `useIsOpenNext`；设置入口的钩子 `useIsSettingsOpen`、`useSettingsEntryBadge`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workbench`        | 浮岛的齿轮、⌘,、菜单「设置…」和「检查更新…」（开到「系统 › 关于」并查一次，`app-update/check-updates-menu.ts`，需求 0288）、占位上的「去装插件」「安装」「看详情」都只经设置入口契约说话，壳子里不写插件 id；设置起不来时开安全模式页                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

设置里的内容不进画布的布局，也不存；设置的值由登记它的一方自己读写。从外面打开设置（开关、开到「界面插件」页、某个插件的详情、装插件、「关于」）只经设置入口契约 `settings-entry` 的 `open(去哪)`。

## host 骨架

需求和设计在 [specs/0019-host-skeleton.md](specs/0019-host-skeleton.md)，这里只说代码在哪。

| 位置                | 放什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host-core`         | `createHost`：cordis 根上下文、日志文件（`log-file.ts`）、`hostId` 和窗口凭据（`identity.ts`）；`src/remote/`：内核自己的服务表（`remote-hub.ts`）、方法调用（`call-method.ts`）、订阅和按 seq 去重（`subscription.ts`、`event-sequencer.ts`）、内置的 `host` 服务；`src/services/`：服务中介（需求 0252）——插件服务的门面槽（`service-slot.ts`：挂实现、报状态、换代时包拆 epoch）、后台 ctx 的 `services`（`host-services.ts`：`use` 的门面、`provide`、按 `requires`、`allow` 核）；`src/plugins/`：插件服务——插件仓（`store/`）、检索和下载（`market/`）、拆包核包（`package/`）、要登记的候选（`plugin-candidates.ts`、仓库插件 `repo-candidate.ts`）、登记服务门面槽和扩展点（`registration/host-registrar.ts`）、触发和试用（`activation/host-activator.ts`）、一个插件的后台部分怎么起停（`loader/host-loader.ts`）、按配置登记撤掉和换代（`plugin-service.ts`）、`shared.js` 的配置和状态（`plugin-shared.ts`）、内置的 `plugins` 服务（`plugins-remote.ts`）；`src/connection/`：WebSocket 服务、每条连接的握手、心跳租约（`socket-lease.ts`）和积压上限；`src/fs/`：内置的文件服务 `fs`（`fs-service.ts` 登记进服务表 `RemoteHub`），直接用 Node 读盘：读目录和缓存（`directory-snapshot.ts`、`directory-cache.ts`）、分页排序筛选（`directory-pages.ts`）、目录建议（`directory-suggestions.ts`）、监听（`directory-watches.ts`；进程里所有系统监听经 `system-watches.ts` 开，谁开关了其余的对一次账，需求 0167）、面包屑和常用位置（`host-paths.ts`、`places.ts`）、Mac 上读访达侧栏（`finder-sidebar.ts`）、按标签找（`tagged.ts`）、取每一项的真实图标（`file-icons.ts`）、读文件内容（`file-content.ts`）和按名字找文件的常驻文件清单（`file-indexes.ts` 管各个文件夹的清单和递归监听，`file-index.ts` 是一份清单，`name-match.ts` 是驼峰匹配和打分） |
| `apps/host`         | 进程入口 `main.ts`；读环境变量（`environment.ts`）、抢锁（`host-lock.ts`）、启动和停止（`run-host.ts`）、给拉起方的 `host.sock`（`shell-socket.ts`）；拉起本机 host 的启动器（`launcher.ts`）；开发入口 `main.ts` 另交仓库插件（`repo-plugins.ts`，构建 `plugins/` 下第 2 版的插件），打包后的入口 `packaged-main.ts` 不交；装着的插件由 host-core 从插件仓读；软件的完整版本号由拉起方经 `OPENATELIER_APP_VERSION` 交来（没给是开发版的 `0.0.0-alpha`），`app-version.ts` 只判两个版本是不是同一版。`src/testing/` 是 host 契约测试用的示例服务和测试入口：什么都不挂的（testkit 默认起的）、挂示例服务的（经 `testOnlyServices` 直接挂在 host 上），测试入口移进废纸篓一律移进数据目录旁边的临时目录（`test-trash.ts`），正式入口显式交这台电脑的废纸篓，测插件机制的插件见 `plugin-lab.ts`（现构建放进插件仓），都不起内部引擎                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `testkit/src/node/` | 子路径 `@openatelier/testkit/node`：`startHostProcess` 起真实 host 进程，`connectProtocolClient` 直接收发协议帧                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

插件的后台部分是一个 cordis 插件，入口 `src/host/index.ts` 只导出 `apply`，在 `apply` 里调 `ctx.services.provide(契约, 实现)`。host-core 的插件服务按候选的顺序起、倒着停；每个插件装在自己的隔离上下文里（`ctx.self` 是它自己的，`services`、`extensions` 等成员起之前挂好），`apply` 抛错只标它失败；`provide` 只收它清单里声明了的服务（需求 0252）。

## 配置

需求和设计在 [specs/0050-config-store.md](specs/0050-config-store.md)，这里只说代码在哪。核心配置在 host 数据目录的 `config/<分类>.json`，插件自己的配置在 `config/plugins/<插件 id>.json`（需求 0109）；允许注释，能手改。核心有 `general`、`keybindings`、`models`、`appearance`、`plugins`（插件的启用和停用，需求 0107）五类。

| 位置          | 放什么                                                                                                                                                                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`      | `defineConfig`、声明识别和唯一的文件路径规则 `configPaths`、按项校验和补默认值（`valid-items.ts`）；子路径 `@openatelier/config/file` 是文件的文字：读、按项改、导出 JSON Schema，只有 host 用                                                           |
| `sdk`         | 页面上 `ctx.config` 的接口 `ConfigStore`（设备范围的分类直接读写，主机范围的经 `forHost(hostId)`）和 host 上的 `HostConfigStore`（这台主机自己的，两种范围都收）、核心分类的声明（`config-categories.ts`）、两端共用的配置访问规则（`config-access.ts`） |
| `host-core`   | `src/config/`：`ctx.config` 的实现（`host-config.ts`，盯着核心和插件目录、动态登记分类；插件服务管理登记周期）、一类配置的读和写（`config-category.ts`）、读写盘上的文件（`config-files.ts`）、内置的 `config` 服务（`config-service.ts`）               |
| `client-core` | `src/config/`：客户端的 `ctx.config`，跟着本机 host；连上之前用上次留在本地的值（平台接口 `ConfigCache`，浏览器端在 `apps/web/src/storage/config-cache.ts`）                                                                                             |

读写配置文件只经 host 的 `ctx.config`；界面、Mac 客户端的主进程都不自己去读文件。

改了怎么生效（[specs/0052-settings-general-shortcuts.md](specs/0052-settings-general-shortcuts.md)）：`@openatelier/workbench` 的 `live-settings.ts` 把配置换成会变的键盘设置和界面语言，变了就把新的交给 `Workbench`（`live-workbench.tsx`；页面入口和 testkit/page 共用，需求 0269），外壳和组件不知道配置的存在；改过的快捷键同时经 preload 的 `openatelierKeyboard` 交给 Mac 客户端的主进程，它在页面之前认全屏键。用户在设置里录键（`@openatelier/ui` 的 `useShortcutRecorder`）时，全屏键先放开，不然录不到。

外观（[specs/0103-appearance-themes.md](specs/0103-appearance-themes.md)）：`client-core` 的 `AppearanceRuntimeService`（`ctx.appearance`）订 `appearance` 配置、主题登记表 `ctx.themes` 和系统深浅，变了从头算出整段样式；`apps/web/src/appearance.ts` 把它整块贴进页面唯一的 `<style data-openatelier-appearance>`，留一份在 `localStorage` 给首屏脚本（`src/boot/appearance-boot.ts`，构建时内联到 `<head>` 最前面，主脚本跑之前就贴上），外框色经 preload 的 `openatelierWindow` 交给 Mac 客户端的主进程当窗口底色。

## 插件状态

需求和设计在 [specs/0110-state-for-plugins.md](specs/0110-state-for-plugins.md)，这里只说代码在哪。每份状态是 host 数据目录里的 `state/<插件 id>/<状态名>.json`（`{ version, revision, value }`），软件自己写，不给人手改。

| 位置          | 放什么                                                                                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protocol`    | `state` 服务（`get`、`update`、`changes`）、状态现在的样子 `{ value, revision }`、状态名的写法、值的大小上限和量法（`STATE_VALUE_MAX_BYTES`、`stateValueBytes`）                                                                                                    |
| `sdk`         | `defineState`、`ctx.state` 的接口 `StateStore`、按声明读值和校验新值的纯函数（`state.ts`，host 和客户端共用）                                                                                                                                                       |
| `host-core`   | `src/state/`：host 上的 `ctx.state`（`host-state.ts`，登记、按调用方的 fiber 认插件）、一份状态的条目和排成一队的写（`state-entry.ts`）、读写盘上的文件（`state-files.ts`）、内置的 `state` 服务（`state-service.ts`）。什么时候登记归插件服务的 `plugin-shared.ts` |
| `client-core` | `src/state/`：客户端的 `ctx.state`，跟着本机 host；连上之前给上次留在本地的值（平台接口 `StateCache`，浏览器端在 `apps/web/src/storage/state-cache.ts`，按 host 分开存、记着上次的本机 host）                                                                       |

## 画布的本地存储

需求和设计在 [specs/0004-canvas-storage.md](specs/0004-canvas-storage.md)，这里只说代码在哪。布局存在客户端本地，不存 host：Mac 客户端一份，每个浏览器页面来源一份。

| 包             | 放什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sdk`          | `defineModel` 的 `persisted`、`persistedVersion`、`migrate`，以及 `create` 返回的 `snapshot`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `client-core`  | `src/storage/`（内核，需求 0281）：按分区存的记录和一批改动（`records.ts`，分区是界面角色名）、存储结构的版本（`schema.ts`，版本对不上整个库删掉重建）、存储会话（`storage-session.ts`：编辑锁、写入权编号、只读、暂存、接管，各分区经 `StoragePartition` 读写）、写入队列（`write-queue.ts`）；平台接口（`platform.ts`）和它们的内存版（`memory-platform.ts`）。`src/canvas-storage/`（画布那一半，0274 跟画布一起搬走）：画布在 `canvas` 分区里的格式（`canvas-records.ts`）、坏数据的修复（`repair.ts`、`repair-canvas.ts`）、读分区和启动清扫（`canvas-load.ts`）、页签内容的校验和迁移（`tab-state.ts`）、盯着模型记改动（`change-tracker.ts`）、画布的存储会话（`canvas-persistence.ts`） |
| `apps/web`     | `src/storage/`：四个平台接口的浏览器实现（IndexedDB、Web Locks、动画帧和计时器、页面事件）；`desktop-bridge.ts` 是跟 Mac 客户端主进程之间关窗前冲刷的约定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/desktop` | 从 `openatelier://` 加载页面、开发版和测试用的数据目录、关窗口和退出前的冲刷握手；拉起本机 host 见「本机 host 怎么拉起来」；装软件更新、回到上一个版本（`update/swap.sh` 换包脚本，需求 0226）；软件图标（`icons/`，每个通道一套，需求 0234）                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workbench`    | `src/persistence/`：只读和写失败的提示条、「在这里编辑」；页签上的小提示和「打不开」的占位在卡片那边                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

存储、编辑锁、调度、页面生命周期是每个有界面的入口都必须提供的平台能力（`StoragePlatform`），不走 `platform.has()` 判断；`client-core` 只用这四个接口，不碰 DOM。

## Mac 客户端的窗口

需求和实测在 [specs/0011-mac-titlebar.md](specs/0011-mac-titlebar.md)，顶栏的内容在 [specs/0012-editor-frame.md](specs/0012-editor-frame.md)。

- 窗口没有系统标题栏，红绿灯浮在页面的顶栏里。窗口参数只在 `apps/desktop/src/main.ts` 里：它打开 Web 标准的 Window Controls Overlay，页面经 CSS 的 `env(titlebar-area-x)` 知道红绿灯占到哪（全屏时和浏览器页面里没有）。`workbench` 的顶栏在哪个入口里都是 40 高，只按这个位置把画布名往右让，不判断自己在哪个入口里；浮层的高也设 40，红绿灯才在顶栏里居中。
- 顶栏整条是拖动窗口的区域（`-webkit-app-region: drag`）。Chromium 算拖动区域时不看谁盖在谁上面，所以**会伸进顶上那条的、能点的浮层，自己要标 `-webkit-app-region: no-drag`**，不然按下去就是拖窗口。新加菜单、面板、提示条这类浮层时照做；`tests/desktop/window-chrome.spec.ts` 会查顶上那条里有没有能点的东西落在拖动区域里。

## 本机 host 怎么拉起来

需求在 [specs/0037-desktop-host.md](specs/0037-desktop-host.md)。

- `apps/host` 导出启动器 `@openatelier/host/launcher`（`launcher.ts`）：数据目录上没有 host 就拉起一个，有同版本的就经 `host.sock`（`shell-socket.ts`；不在数据目录里，在每个用户一个的私有短目录 `/tmp/openatelier-<uid>/`，文件名取数据目录的哈希，路径定长，免得数据目录一长就超过 Unix 套接字路径的上限，需求 0262）登记凭据接上，版本不同就请它退出；拉起的 host 意外退出、接上的不在了，按退避重新拉起，端口和凭据不变。软件换包前主进程也经它问 host：再核一次能不能装（需求 0225），关上插件的操作队列、不装了再打开（`holdPlugins`、`releasePlugins`，需求 0258）。host 打给拉起方的 `READY`、`RUNNING` 那一行的格式在 `launch-lines.ts`。
- Mac 客户端的主进程和 `pnpm dev:web`（`scripts/dev-web.ts`）都用它。Mac 客户端用 Electron 自带的 Node 跑 host，经 preload（`apps/desktop/src/preload.cjs`）把地址和凭据交给页面；开发页面经 `VITE_OPENATELIER_LOCAL_HOST` 拿到。页面在 `apps/web/src/local-host.ts` 里把它登记成本机 host。
- 凭据由启动器生成，一次会话一份：拉起时经环境变量交给 host，host 读完就从自己的环境里删掉；接回时经 `host.sock` 登记。

## vendor 里的 cordis

cordis 的源码里有只当类型用、却没标 `type` 的导入，也有不能直接擦除的语法，不能原样交给严格的类型检查，也不能直接在 Node 里跑。所以 `pnpm install` 时先把它编译到各包的 `lib/`（JS 和类型声明），其他包用的是编译结果，跟用 npm 上发布的 cordis 一样。版本、上游提交号和本地修改见 [vendor/README.md](../vendor/README.md)。
