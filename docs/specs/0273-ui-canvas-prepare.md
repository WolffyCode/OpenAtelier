# 0273 界面框架插件化：切开页签、画布只走内核服务

> **状态：** 进行中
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

- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [ ] 页签切成两半：页签的位置（`ContentTabState`）还在画布状态里；页签的模型实例归内核组件宿主，`mount` 建、`release` 撤。画布、设置里的卡都经它建模型，`SettingsContents` 和运行时里建页签模型那一份删掉。单测覆盖：
  - 建好、建失败重试；
  - 组件没挂上时按插件换占位，挂上了就建；
  - 暂停和恢复；
  - `release` 之后再发请求认不出来；
  - 同一个 `tabId` 重复 `mount` 被拒；
  - 等模型建好（含页签撤了）。
- [ ] 视口外的卡照样有模型：画布按画布状态给每个内容页签 `mount`，不看卡画没画，暂停、恢复照旧按露没露在屏幕上。现有 `open-router.test.ts`、`workbench-runtime.test.ts` 里打开到视口外的卡、删画布连页签一起销毁、关页签等存好再销毁的用例照过。
- [ ] 新加四个内核页面侧服务，都只给系统插件：`components`、`storage`、`notifications`、`window`。`shortcuts` 只加不改。`kernel-contracts.test.ts` 覆盖。
- [ ] 画布的 5 个目录（不算测试）对内核只剩 `shell-service.ts`、`prefs.ts`（本机偏好，变成插件后换成 `ctx.prefs`），外加浮岛那一个 slot（`island/canvas-island-controls.tsx`，0276 去掉）。用一个脚本测试守着：import 了别的内核文件就挂。
- [ ] 画布自己的文案从 `messages.ts` 拆到 `canvas/canvas-messages.ts`，内核只留内核和组件宿主那一半的文案，没有一句写两份。
- [ ] 合进 alpha 以后软件照常能用；5173 上看不出变化。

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

interface MountedComponent {
  content(): TabContent;          // 建模型中、能显示了、建失败、各种占位
  setActive(isActive: boolean): void;
  whenReady(): Promise<ModelInstance | undefined>;
  retry(): void;
  release(how: 'closed' | 'restart' | 'reload'): void;
}
```

- **为什么 `mount` 回句柄，不回元素。**
  - 模型和视图分开：模型不依赖 React，视口外的卡也有模型，只是暂停着。
  - 视图要的大小、焦点、只读是卡给的，一个写死的元素带不进去。
  - 所以画内容另开一个方法 `components.render(tabId, situation)`，大小、焦点、只读从 `situation` 带进去。
- **谁调 `mount`。**
  - 画布：运行时按画布状态，给每个内容页签调一次，画布模型一变就对一遍。关页签 `release('closed')`；组件挂上、卸掉要重建时 `release('restart')`；删画布、整个重读时，这张画布上的页签全部 `release`。
  - 设置里的卡：设置页开卡时 `mount`，收卡时 `release`。
- **模型挂在内核下面，不再挂在画布模型下面。** 画布模型的上下文本来就不提供任何服务，组件模型经上下文拿的 `open`、`hosts`、`state` 这些都在根上，换爸爸不影响它们。删画布时由画布逐个 `release`，「删画布的事务存好再销毁」照旧（`release('closed')` 等存储写完）。
- **还开着的那一份**：
  - 组件挂上、卸掉、插件表变了时，按插件换占位、重建；
  - 存着的内容比组件新时打不开。

  这两样原来画布和设置各写一份，现在只在组件宿主里写一份。

- 0273 里画布在 `client-core` 那一半直接调 `ComponentHost.mount`；0274 画布搬成插件时改成经 `ctx.services.use(components)` 的门面调，那时 `mount` 才进页面侧契约。

### 新加的内核页面侧服务

照 0264 的约定：每个服务只开画布此刻真要用的方法，后面的份要用再加（只加不改）。规则写在 `@openatelier/protocol` 的 `shell-page-contracts.ts`，接口类型写在 `@openatelier/ui` 的 `shell-services/`。

| 服务              | 这一份开的方法                                                                                                                                                        | 取代的                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `components`      | `render(tabId, situation)`：画页签的内容（含各种占位）；`model(tabId)`：建好了的模型和组件；`subscribe`；`definition(componentId)`、`acceptorsOf(kind)`：读组件登记表 | 画布直接用的 `TabContentView`、`runtime.tabContent`、`runtime.components` |
| `storage`         | `isReadOnly()`、`tabNotice(tabId)`、`subscribe`                                                                                                                       | `usePersistenceStatus`、`useTabNotice`                                    |
| `notifications`   | `reportFailure(error)`：底部提示「操作没成功：原因」；`reportError(message, error)`：记进日志                                                                         | `command-feedback.ts`、`runtime.reportError`                              |
| `window`          | `controlsBand()`：顶上红绿灯那一条此刻多高；`subscribe`                                                                                                               | `window-chrome/window-controls.ts`、`traffic-chip.ts` 的直接 import       |
| `shortcuts`（加） | `globalShortcuts()`：插件登记的全局快捷键；`setPageScopes(collect)`：正显示的那一页登记它那几层按键                                                                   | `pluginGlobalBindings(runtime)`、`usePageScopes`                          |

- `hosts` 这一份不做：画布只在页签上记 `hostId`，不调主机服务，留给第一个用它的那一份。
- `storage` 只开存储状态这一类。画布格式那三件（`layoutOf`、`canRestoreDeletedCanvas`、`releaseDeletedCanvas`）是画布自己的，留在画布运行时，0274 跟画布一起搬。

### 挪进 `packages/ui` 的公用件

下面这些不碰内核的状态，挪进 `@openatelier/ui`，画布、浮岛、设置都从那里拿。原地删掉，调用处逐个改：

- 外壳命令的键：`shellBinding`、`useShortcutLabeler`、`useShellShortcutLabel`。
- 弹层：`BLOCKING_POPUP`、`useDismiss`。
- 图标画法常量：`icon-variants.ts`。
- 卡的框和内容区：`CardBox`。
- 浮层的选择器：`FLOATING_BAR_SELECTOR`。
- 两个包门面的钩子，改成收门面：读避让区的 `useAvoid(avoid, select)`、读设置入口的 `useIsSettingsOpen(entry)`。

### 画布自己的

- 页签怎么显示（标题、图标、别名、卡片类型兜底）是画布的概念，`component-host/tab-display.ts` 挪进 `card/`，经 `components.model` 读。设置里的卡只要一个标题，由组件宿主给一个只按组件算的钩子。
- 文案：画布用的那些拆进 `canvas/canvas-messages.ts`。

### 考虑过、没选的

- **`mount` 照原样回 `{ element, release }`**：建模型的那段画布代码在 `client-core`，不依赖 React，拿不住元素；改成 React 一侧挂了视图才 `mount`，视口外的卡就没有模型，打开请求没人接。
- **这一份就把 `mount` 放进页面侧契约**：0273 里没有经门面调它的使用方，0274 画布变成插件时随第一个使用方进。

## 合进 alpha 以后

- **软件为什么还能用**：只换了模型归谁、画布经什么说话。画布还在壳子里，页签、设置里的卡建模型的规矩跟原来一样，现有测试原样过。
- **5173 上能看到什么**：看不出变化。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
