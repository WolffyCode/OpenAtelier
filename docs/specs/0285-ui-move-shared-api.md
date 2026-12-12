# 0285 界面框架插件化：设置和画布搬家共用的接口

> **状态：** 已完成
> **分支：** `feat/ui-move-shared-api`

## 背景

0269 把设置搬成系统插件，0274 把画布搬成系统插件。插件只能依赖 `@openatelier/sdk`、`@openatelier/ui`、`@openatelier/testkit`，两份搬家都要用到几样现在只在 client-core、或者只在 ui 里的东西：

- **页面侧契约的接口放错了包。** 避让区、通知、设置入口、存储状况、窗口这五个契约不带 DOM、React 类型，按 [plugins.md](../plugins.md) 的规矩该放 sdk，却还在 ui。设置的模型、内核运行时（client-core）都不能依赖 ui。
- **画布和设置共用的几条规则在 client-core。** 「是不是已经开着同一个东西」「打开到它时交代一声」「组件声明的出厂跳转」「页签叫什么」，画布上的页签和设置里的卡都用；还有 id 的生成、模型实例、变化通知。
- **组件宿主门面只能读。** 设置里的卡、画布上的页签都要自己挂内容（建模型、等模型建好），门面 `openatelier.shell/components` 只有画和读的方法。
- **设置面板从齿轮长出来，要知道齿轮在哪。** 现在浮岛把齿轮的框报进壳子的弹层状态，设置变成插件以后读不到。

这几样单独先合，0269、0274 搬家时直接用。**行为不变**：设置、画布都还在壳子里。

## 用户场景

1. 用户照常用软件，看不出变化：设置照旧从齿轮长出来、缩回齿轮里。
2. 写系统插件的人从 `@openatelier/sdk` 拿这几个契约、规则和 id 生成函数，经 `components` 门面挂自己的内容。

## 验收标准

- [ ] **五个契约进 sdk**：`avoid`、`notifications`、`settings-entry`、`storage`、`window` 的接口和契约在 sdk；避让区用到的窗口几何（`WindowEdge`、`PixelRect`、`PixelSize`、`Insets`、`NO_INSETS`、`clearOfControlsBand`）一起进 sdk。ui 只留读它们的钩子（`useAvoid`、`useIsReadOnly`、`useControlsBand`、`useIsSettingsOpen`、`useSettingsEntryBadge`），不转出；用到的地方都改从 sdk 拿。
- [ ] **设置入口的帮手进 sdk**：`isSettingsOpenNow`、`subscribeSettingsOpen`、`withSettingsOrSafeMode`、`toggleSettingsOrSafeMode`、`closeSettingsIfOpen`，加上读角标的 `settingsBadgeNow`、`subscribeSettingsBadge`。它们不带 React，内核运行时也要用。
- [ ] **共用的规则进 sdk，client-core 原处删**：`isSameJson`、`isShowing`、`revealIn`、`declaredOpenOf`、`describeTab`、`tabCallbackReporter`、`readOr`；id 的生成和校验（`createCanvasId`、`createCardId`、`createTabId`、`createGroupId`、`isCanvasId`、`isCardId`、`isTabId` 和三个 schema）；`createModelInstance`；`createChangeNotifier`。
- [ ] **组件宿主门面 1.1**：加 `mount`、`whenReady`。门面只收挂内容的那几样，主机、存储不经门面开。单测：挂上以后 `whenReady` 等到模型、`model` 读得到、撤了读不到；多塞的存储不交给组件宿主。
- [ ] **设置入口契约 1.1**：加 `reportAnchor(box)`。浮岛把齿轮的框报给设置入口：提供方不在时记着，来了补报；面板从它长出来。弹层状态里的 `settingsEntryBox` 删掉。单测：提供方不在时不调门面、来了补报最后一次；停了以后不再补报。浮岛单测照旧核齿轮的框。
- [ ] `docs/plugins.md` 照改。
- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [ ] 合进 alpha 以后软件照常能用，5173 上看不出变化。

## 设计

动了 sdk 的导出、两个页面侧契约，所以写这一节。

### 放哪

| 东西                                 | 放哪                           | 为什么                                                                       |
| ------------------------------------ | ------------------------------ | ---------------------------------------------------------------------------- |
| 五个契约的接口和契约                 | sdk `shell-page-services.ts`   | 不带 DOM、React 类型；模型（按没有 DOM 的类型检查面编）和内核运行时都要用    |
| 窗口几何                             | sdk `window-geometry.ts`       | 避让区的接口用到，ui 的弹出位置也用                                          |
| 设置入口的帮手                       | sdk `settings-entry-access.ts` | 都是「先看提供方在不在」再调门面：提供方不在时门面一调就同步抛 `UNAVAILABLE` |
| 挂内容的类型（宿主回调、挂上的句柄） | sdk `component-mount.ts`       | 门面和内核的组件宿主用同一份；内核的 `MountInput` 在它上面多主机、存储两样   |
| 共用规则、id、模型实例、变化通知     | sdk                            | 画布、设置变成插件以后都只能依赖 sdk；只留一份                               |

`isShowing` 读的内容原来是内核的 `TabContent`，改成建好了的模型句柄（还没建好是 `undefined`），插件经门面的 `model(tabId)` 就能给。

### 组件宿主门面 1.1

| 方法               | 风险 | 说明                                                                                                                                                               |
| ------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mount(input)`     | 安全 | `tabId`、`componentId`、`params`、宿主回调（`open.request`、`locate`、`focus`）。回句柄 `{ setActive, release }`，模型由内核按 id 建、管一生；挂的一方停了要自己撤 |
| `whenReady(tabId)` | 读   | 等这份内容的模型建好；建不起来、撤掉了回 `undefined`                                                                                                               |

画布那一半要的主机和存储，到画布变成插件时按它的需要再加。page 接口第 3 级还没发过版，不抬级别。

### 设置入口契约 1.1

加 `reportAnchor(box: PixelRect | null)`（风险：读）：齿轮此刻在哪（视口坐标），面板从它长出来、缩回它里面。浮岛经 sdk 的 `settingsAnchorReporter` 报：提供方在线才调，提供方来了补报最后一次。现在设置还在壳子里，框记在设置自己的界面状态里。

**这是过渡**：0276 齿轮变成设置自己往侧边栏插的按钮以后，设置自己知道齿轮在哪，`reportAnchor` 连同浮岛读角标那一路一起删。

## 合进 alpha 以后

- **软件为什么还能用**：只是挪了地方、加了门面方法；设置、画布都还在壳子里，照旧走原来的路。齿轮的框从弹层状态换到设置入口，面板照旧从齿轮长出来。
- **5173 上能看到什么**：看不出变化。

## 留给后面的

- 0269：设置搬成插件，经 `components` 门面挂卡、经 `settings-entry` 收齿轮的框。
- 0274：画布搬成插件，用这里的规则、id、模型实例；门面的 `mount` 按画布的需要加主机、存储。
- 0276：删 `reportAnchor` 和浮岛读角标那一路。

## 验收记录

| 验收标准                                                     | 怎么验的                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 五个契约进 sdk，ui 只留钩子                                  | `pnpm check:quick` 全量：类型（四个类型检查面，模型那一面没有 DOM）、依赖边界、没人用的代码都过；`packages/ui/src/index.ts` 不再转出这几个，用到的地方都从 `@openatelier/sdk` 拿                                                                                                                                                                                 |
| 设置入口的帮手进 sdk                                         | 同上；`packages/ui/src/shell-services/settings-entry.test.tsx` 照旧过（钩子现在调 sdk 的帮手）                                                                                                                                                                                                                                                                   |
| 共用的规则、id、模型实例、变化通知进 sdk，client-core 原处删 | 同上；挪过去的单测（`sdk/src/tab-display.test.ts`、`same-json.test.ts`、`model-instance.test.ts`）在 sdk 里照旧过；client-core 里 `ids.ts`、`notifier.ts`、`routing/same-thing.ts`、`routing/shown-thing.ts`、`runtime/tab-display.ts`、`runtime/component-callback.ts` 都没了                                                                                   |
| 组件宿主门面 1.1                                             | `packages/workbench/src/component-host/components-service.test.tsx`「经门面挂上的内容由内核建模型…」「门面只收挂内容的那几样：多塞的存储不交给组件宿主」                                                                                                                                                                                                         |
| 设置入口契约 1.1                                             | `packages/sdk/src/settings-entry-access.test.ts` 两条；`packages/workbench/src/island/island-boxes.test.tsx`「设置入口的框是齿轮在屏幕上的框…」改成读设置的界面状态，照旧过                                                                                                                                                                                      |
| `docs/plugins.md` 照改                                       | 页面侧服务那一段：sdk 里的契约、组件宿主门面的 `mount`、`whenReady`，设置入口的 `reportAnchor`                                                                                                                                                                                                                                                                   |
| 现有单测、端到端原样过                                       | 单测静态数 `test(` 用例：alpha e4a9978e 327 条 → 分支 331 条（新加 4 条），`skip` 0 → 0；`pnpm check:quick` 全量过。端到端 `pnpm test:e2e tests/e2e/settings tests/e2e/canvas-shell tests/e2e/safe-mode` 149 条全过；Mac 客户端 `pnpm test:desktop tests/desktop/settings.spec.ts tests/desktop/shortcuts.spec.ts tests/desktop/window-chrome.spec.ts` 11 条全过 |
| 合进 alpha 以后看不出变化                                    | 设置面板从齿轮长出来由上面的浮岛单测和设置端到端守着；合进 alpha 后在 5173 上看                                                                                                                                                                                                                                                                                  |
