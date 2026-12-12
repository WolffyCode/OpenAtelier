# 0273 界面框架插件化：切开页签、画布只走内核服务

> **状态：** 已完成
> **分支：** `feat/ui-canvas-prepare`

## 背景

画布要搬成页面侧系统插件。插件拿不到壳子里的东西，只能经服务中介用内核的服务。0264 已经在页面上长出第一批内核服务（`overlays`、`avoid`、`settings-entry`、`shortcuts`），画布开菜单、出提示、读避让区、找设置已经改走它们。可画布还有一大块直接摸内核：

- **页签的模型**：由 `WorkbenchRuntime` 按画布状态建，挂在画布模型下面；设置里的卡另有一份几乎一样的代码（`SettingsContents`）。内核的组件宿主只管「请求交给谁」，不管模型的一生。
- **画布的 5 个目录**（`canvas/`、`canvases/`、`card/`、`drag/`、`links/`）还直接 import 内核的东西：
  - 工作台运行时：报错、存储状态、组件登记表、页签内容；
  - `messages.ts` 里的文案；
  - `command-feedback.ts`；
  - `shortcuts/` 下的按键分发；
  - `window-chrome/` 的红绿灯；
  - 组件宿主的 React 那一半。

这一份把页签切成两半，再把画布对内核的依赖全改成走内核服务。画布还在壳子里，**行为不变**。到 0274 画布搬成插件时，只换取门面的那一行。

## 用户场景

1. 用户照常用画布、设置，看不出变化：卡、页签、联动、找卡片、小地图、只读提示、页签上的小提示都跟现在一样；视口外的卡照样有模型，打开请求照样有人接。
2. 搬画布的人看画布的 5 个目录：
   - 对内核只剩两样：`useShellService(契约)` 和本机偏好；
   - 别的全是画布自己的东西，或者 `packages/ui` 里的公用件。

## 验收标准

- [x] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [x] 页签切成两半：页签的位置（`ContentTabState`）还在画布状态里；页签的模型实例归内核组件宿主，`mount` 建、`release` 撤。画布、设置里的卡都经它建模型，`SettingsContents` 和运行时里建页签模型那一份删掉。单测覆盖：
  - 建好、建失败重试；
  - 组件没挂上时按插件换占位，挂上了就建；
  - 暂停和恢复；
  - `release` 之后再发请求认不出来；
  - 同一个 `tabId` 重复 `mount` 被拒；
  - 等模型建好（含建好之前撤了）。
- [x] 视口外的卡照样有模型：画布按画布状态给每个内容页签 `mount`，不看卡画没画，暂停、恢复照旧按露没露在屏幕上。现有 `open-router.test.ts`、`workbench-runtime.test.ts` 里打开到视口外的卡、删画布连页签一起销毁、关页签等存好再销毁的用例照过。
- [x] 新加四个内核页面侧服务，都只给系统插件：`components`、`storage`、`notifications`、`window`。`shortcuts` 只加不改。`kernel-contracts.test.ts` 覆盖。
- [x] 画布的 5 个目录（不算测试）对内核只剩 `shell-service.ts`、`prefs.ts`（本机偏好，变成插件后换成 `ctx.prefs`），外加浮岛那一个 slot（`island/canvas-island-controls.tsx`，0276 去掉）。`pnpm check:deps` 守着：import 了别的内核文件就挂。
- [x] 画布自己的文案从 `messages.ts` 拆到 `canvas/canvas-messages.ts`，内核只留内核、浮岛、设置用的。两边都用的只有通用字眼（撤销、取消）和浮岛、设置上也写着的几句画布的话（画布列表、卡数、这张画布上有新打开的东西、没有能显示它的卡片），各带一份：画布变成插件以后拿不到内核的文案。
- [x] 合进 alpha 以后软件照常能用；5173 上看不出变化。

## 设计

改了内核的公开服务（新契约、`shortcuts` 加方法），所以写这一节。

### 页签切两半

| 一半           | 归谁         | 是什么                                                                                    |
| -------------- | ------------ | ----------------------------------------------------------------------------------------- |
| 页签的位置     | 画布         | `tabId`、在哪张卡、排第几、`componentId`、`hostId`、标题别名、参数；存在画布状态里，照旧  |
| 页签的模型实例 | 内核组件宿主 | 按 `tabId` 建的组件模型、它此刻的内容（建模型中、能显示了、各种占位）、暂停恢复、宿主回调 |

内核的 `ComponentHost`（`client-core/src/runtime/component-host.ts`）从「只认宿主回调」长成管模型一生的一方：

```ts
componentHost.mount({
  tabId, componentId, hostId, params,
  host: { open: { request, locate, focus } },  // 宿主回调，0264 的那份
  storage,                                       // 可选：画布给（读存着的内容、盯着写、只读、关页签等存好再销毁）；设置不给
}): MountedComponent;

// 挂的一方拿到的句柄：只管露没露着和撤掉
interface MountedComponent {
  setActive(isActive: boolean): void;
  release(how: 'closed' | 'reload'): void;   // closed：有存储的等存好再销毁；reload：直接销毁
}

// 按 id 读、看活不活动、等、重试在组件宿主上：打开路由、内容区的「重试」按 id 找，不经挂的一方
componentHost.content(tabId); componentHost.isActive(tabId);
componentHost.whenReady(tabId); componentHost.retry(tabId);
```

- **为什么 `mount` 回句柄，不回元素。**
  - 模型和视图分开：模型不依赖 React，视口外的卡也有模型，只是暂停着。
  - 视图要的大小、焦点、只读是卡给的，一个写死的元素带不进去。
  - 所以画内容另开一个方法 `components.render(tabId, situation)`，大小、焦点、只读从 `situation` 带进去。
- **谁调 `mount`。**
  - 画布：运行时按画布状态，给每个内容页签调一次，画布模型一变就对一遍。关页签、删画布 `release('closed')`；存储整个重读时 `release('reload')`。组件挂上、卸掉要重建由组件宿主自己办（先把没写的写掉），挂的一方不管。
  - 设置里的卡：设置页开卡时 `mount`，收卡时 `release`。
- **模型挂在内核下面，不再挂在画布模型下面。** 画布模型的上下文本来就不提供任何服务，组件模型经上下文拿的 `open`、`hosts`、`state` 这些都在根上，换爸爸不影响它们。删画布时由画布逐个 `release`，「删画布的事务存好再销毁」照旧（`release('closed')` 等存储写完）。
- **还开着的那一份**：
  - 组件挂上、卸掉、插件表变了时，按插件换占位、重建；
  - 存着的内容比组件新时打不开。

  这两样原来画布和设置各写一份，现在只在组件宿主里写一份。

- **记错**：建不起来记「页签 <内容 id> 的内容建不起来（组件 <组件 id>）」，画布、设置同一句（设置原来记「设置里的卡 <组件> 建不起来」）；日志名从 `workbench`、`settings` 换成 `component-host`。

- 0273 里画布在 `client-core` 那一半直接调 `ComponentHost.mount`；0274 画布搬成插件时改成经 `ctx.services.use(components)` 的门面调，那时 `mount` 才进页面侧契约。

### 新加的内核页面侧服务

照 0264 的约定：每个服务只开画布此刻真要用的方法，后面的份要用再加（只加不改）。规则写在 `@openatelier/protocol` 的 `shell-page-contracts.ts`，接口类型写在 `@openatelier/ui` 的 `shell-services/`。

| 服务              | 这一份开的方法                                                                                                                                                                                                                                 | 取代的                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `components`      | `render(tabId, situation)`：画页签的内容（含各种占位）；`model(tabId)`：建好了的模型和组件；`subscribe`；`definition(componentId)`、`acceptorsOf(kind)`：读组件登记表；`hasAnyPlugin()`：空画布上「还没有装插件」那句（0274 删掉那句时一起删） | 画布直接用的 `TabContentView`、`runtime.tabContent`、`runtime.components` |
| `storage`         | `isReadOnly()`、`tabNotice(tabId)`、`subscribe`                                                                                                                                                                                                | `usePersistenceStatus`、`useTabNotice`                                    |
| `notifications`   | `reportFailure(error)`：底部提示「操作没成功：原因」；`reportError(message, error)`：记进日志                                                                                                                                                  | `command-feedback.ts`、`runtime.reportError`                              |
| `window`          | `controlsBand()`：顶上红绿灯那一条此刻多高；`subscribe`                                                                                                                                                                                        | `window-chrome/window-controls.ts`、`traffic-chip.ts` 的直接 import       |
| `shortcuts`（加） | `globalShortcuts()`：插件登记的全局快捷键；`setPageScopes(collect)`：正显示的那一页登记它那几层按键                                                                                                                                            | `pluginGlobalBindings(runtime)`、`usePageScopes`                          |

- `hosts` 这一份不做：画布只在页签上记 `hostId`，不调主机服务，留给第一个用它的那一份。
- `storage` 只开存储状态这一类。画布格式那三件（`layoutOf`、`canRestoreDeletedCanvas`、`releaseDeletedCanvas`）是画布自己的，留在画布运行时，0274 跟画布一起搬。

### 挪进 `packages/ui` 的公用件

下面这些不碰内核的状态，挪进 `@openatelier/ui`，画布、浮岛、设置都从那里拿。原地删掉，调用处逐个改：

- 外壳命令的键：`shellBinding`、`useCommandKeyLabeler`（原来的 `useShortcutLabeler`，跟 ui 里取组件快捷键字的那个撞名，换了名字）、`useShellShortcutLabel`、`withEffectiveKeys`（插件全局快捷键换成生效的键）。
- 弹层：`BLOCKING_POPUP`、`useDismiss`。
- 图标画法常量：`icon-variants.ts`。
- 卡的框和内容区：`CardBox`。
- 红绿灯那一条的让法：`clearOfControlsBand`。
- 包门面的钩子，收门面当参数：`useAvoid(avoid, select)`、`useIsSettingsOpen(entry)`、`useSettingsEntryBadge(entry)`、`useControlsBand(window)`、`useIsReadOnly(storage)`、`useTabNotice(storage, tabId)`、`useReadyComponent(components, tabId)`、`useReadyState(components, tabId)`、`useHasAnyPlugin(components)`。内核里那几份包 `useShellService` 的钩子（`settings-entry.ts`、`useAvoid`）删掉，浮岛、设置也改用这些。

### 画布自己的

- 页签怎么显示（标题、图标、别名、空白页签）是画布的概念，`component-host/tab-display.ts` 挪进 `card/`，经 `components.model` 读。设置里的卡只要一个标题，由组件宿主给一个钩子（`useContentTitle`）：组件给的标题 → 指向它的卡片类型的名字 → 组件 id，跟原来一样。组件的页签回调出错「同一个页签同一个回调只记一次」挪进 client-core（`tabCallbackReporter`），两边共用。
- 找卡片、缩放菜单从浮岛上的按钮弹出时，位置按避让区里那一条登记的框算（`canvas/bar-placement.ts`，`popoverPlacement`），不再拿浮岛 DOM 上的属性去找浮岛的元素。浮岛自己的属性名留在浮岛里，不进 ui。
- 文案：画布用的那些拆进 `canvas/canvas-messages.ts`。
- 弹层的 `showToast` 收「待翻译的文字」（只加不改）：`notifications.reportFailure` 是内核在渲染之外调的，拿不到此刻的界面语言，按两种语言都写好交给提示条，显示时再取。

### 考虑过、没选的

- **`mount` 照原样回 `{ element, release }`**：建模型的那段画布代码在 `client-core`，不依赖 React，拿不住元素；改成 React 一侧挂了视图才 `mount`，视口外的卡就没有模型，打开请求没人接。
- **这一份就把 `mount` 放进页面侧契约**：0273 里没有经门面调它的使用方，0274 画布变成插件时随第一个使用方进。

### 版本和以后要删的

- `components.hasAnyPlugin` 是这一份加、0274 删掉空画布那句提示时一起删。页面侧接口第 3 级还没发出去，0273 到 0274 之间不发版就不用涨级别；中间要是发了一版，0274 删它时抬 `minLevel`（主对话记在方案里）。

## 合进 alpha 以后

- **软件为什么还能用**：只换了模型归谁、画布经什么说话。画布还在壳子里，页签、设置里的卡建模型的规矩跟原来一样，现有测试原样过。
- **5173 上能看到什么**：看不出变化。

## 验收记录

| 验收标准                                 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 现有单测、端到端原样过                   | `pnpm check:quick`（14 项静态检查 + 全部单测）通过。端到端全量一遍：改前（alpha b16aabc3）改后都是 201 条（appearance 3、canvas-shell 118、plugins 10、settings 27、storage 32），`skip`、`fixme` 都是 0；第一遍 200 过、1 条挂——`card-contracts.spec.ts`「模型创建出错」查的日志是「页签 … 的内容建不起来」，组件宿主一开始写成了不带「页签」的说法，改回原来的说法后这个文件 10 条重跑全过。`pnpm test:desktop` 的 settings、shortcuts、window-chrome 三组 9 条全过。单测里改了的：`workbench-runtime.test.ts`「新增空白卡」改成断言模型挂在工作台下面（不再挂在画布模型下面，这是这一份的设计）；`component-host.test.ts` 整个换成组件宿主管模型一生的 6 条（原来测宿主回调的 2 条并进第 1 条）；测运行时 `tabContent`、`isTabActive`、`whenTabReady`、`retryTab` 的用例改读 `runtime.componentHost`；`kernel-contracts.test.ts` 页面侧多了四个；`check-dependencies.test.ts` 加 2 条 |
| 页签切成两半                             | `client-core/src/runtime/component-host.test.ts`：建好、打开请求交给挂它的一方（模型里再起的 fiber 也认得出）、撤掉以后认不出；同一个 id 挂两次被拒；建失败是 failed、重试再建；组件没挂上是占位、挂上了建、卸掉回到占位；露没露着先记下、建好了照着办、之后跟着暂停恢复；建好之前撤掉等的人拿到 `undefined`。`settings-contents.ts` 删了，`settings-page.test.ts` 原样过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 视口外的卡照样有模型                     | `workbench-runtime.test.ts`「关掉页签后它的模型销毁…」「删掉画布时，它上面所有页签的模型都销毁」「只有露在屏幕上的卡的当前页签是活动的…」「没打开过的画布不建模型…切走的画布上的页签都暂停」、`open-router.test.ts`「回 opened、focused 时接收页签的模型已经建好…」、`canvas-view.test.tsx`「视口外的卡的页签模型暂停、不挂视图；镜头挪过去以后恢复…」照过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 四个新服务、`shortcuts` 只加不改         | `protocol/src/kernel-contracts.test.ts`：页面侧八个都只给系统插件；`shortcuts` 版本 1.1，原有两个方法不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 画布五个目录对内核只剩两样               | `scripts/check-dependencies.ts` 的 `checkCanvasKernelImports`，`pnpm check:deps` 跑；浮岛里的 slot 文件也查，另外只许浮岛的 slot 和样式。`check-dependencies.test.ts`「画布只经内核服务」3 条                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 画布的文案拆开                           | `canvas/canvas-messages.ts`；类型检查通过即证明画布那几个目录里取的键都在它里面，内核的 `messages.ts` 里画布独用的键都删了                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 合进 alpha 以后照常能用、5173 看不出变化 | 上面的单测、端到端全量、Mac 三组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

一审返修（审 6b5d0d14 的意见）：

- 浮岛 DOM 属性的选择器不进 ui，找卡片、缩放菜单改按避让区的框摆（看得出的一处差别：浮岛收成圆点时按 ⌘E，找卡片的面板按圆点的框让开，跟原来差几个像素；复审认为这样更对）；「模型此刻活动没有」收成 `componentHost.isActive`，四处都调它；句柄去掉没人用的 `content()`。
- 设置卡的标题照原来带上卡片类型那一级、回调出错只记一次；建不起来那句日志带上组件 id；存储门面统一叫 `tabNotice` / `TabNotice` / `useTabNotice`；浮岛 slot 文件也进画布边界检查。
- 补的测试：`workbench-runtime.test.ts`「删掉画布时……」在存储写完之前断言还没销毁；`persistence.test.ts` 新加「存储整个重读时，页签旧的模型由组件宿主撤掉、销毁……」；`component-host.test.ts` 撤掉以后 `request`、`focus` 也失败，新加「不在任何组件模型里调打开」（共 7 条）；`check-dependencies.test.ts` 新加 slot 文件那条。
