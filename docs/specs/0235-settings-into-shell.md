# 0235 设置照现在的样子搬进壳子

> **状态：** 已完成
> **分支：** `feat/settings-into-shell`

## 背景

设置框架（设置页、页签登记表、往右开卡、搜索）已经在壳子里（`packages/client-core/src/settings/`、`packages/workbench/src/settings/`），但「通用」「外观」「快捷键」「插件」四个系统页签在设置插件 `plugins/settings` 里，靠插件加载器按出厂清单装上。插件机制第二版的骨架合回 `alpha` 以后，现有插件全部不加载（维护者定的），那时设置插件也不加载，设置就只剩一个空框。维护者 2026-12-10 定：骨架开工之前，先在 `alpha` 上把四个系统页签**照现在的样子**搬进壳子，0 个插件也能打开设置；不改样子、不重做（重做的设计已定稿，以后换皮）。同时留好骨架的「界面插件」页签要用的三样：系统页签的登记口、左栏页签的角标、从外面打开到某个页签的某一层。

## 用户场景

1. 用户点浮岛的齿轮或按 ⌘,，设置打开，左栏「系统设置」一组照旧是「通用」「外观」「快捷键」「插件」，每个页签的内容、能做的事都跟以前一样。
2. 一个插件都没装（空壳版、插件全部不加载时），设置照样打得开，四个系统页签都在、都能用；「组件设置」一组写着没有。
3. 骨架以后给「界面插件」页签一个信号源，左栏这个页签旁边就显示有几个新版本，出问题时换成红点；浮岛的齿轮上跟着出一个小点。
4. 软件里别的地方（空画布上的「去装插件」、提示里的「看详情」）能打开设置，直接停在「插件」页签，或者再往右开到某个插件的详情。

## 验收标准

- [x] 四个系统页签不再由插件提供：`plugins/settings` 整个删掉，出厂清单里没有 `openatelier.settings`，代码在壳子里，由入口在装插件之前登记。
- [x] 设置的样子和行为跟搬之前一样：原来设置插件和设置相关的单测、端到端全过（只改导入路径和「插件列表里少了设置这一行」），四个页签搬前搬后截图一致。
- [x] 一个插件都不装时，打开设置，左栏系统一组是「通用」「外观」「快捷键」「插件」四个，按这个顺序，点开每个都有内容；正式构建打空壳版时产物里也有这四个页签。
- [x] 系统页签的登记口：壳子按 id、标题、图标、颜色、顺序、起始的卡登记，按顺序排，跟登记的先后无关；同一个 id 登记两次报错；撤掉登记页签就没了。插件经 `ctx.settingsTabs` 登记的页签一律归「组件设置」。
- [x] 页签的角标：系统页签带一个信号源，给数字时左栏这一项后面画数字，给红点时画红点，没有就不画，信号变了跟着变；有任何一个系统页签带角标时，浮岛齿轮右上角出一个小点（有红点时是红的）。
- [x] 从外面打开：壳子代码（不是插件）调设置的打开，能打开到「插件」页签，再往右开到某个插件的详情。

## 设计

### 要解决的问题

1. 四个系统页签现在靠插件身份（出厂清单里 `system` 角色）归进「系统设置」一组；搬进壳子以后登记方没有插件身份，要一个壳子专用的系统页签登记口，顺序也不能再靠登记先后（骨架的「界面插件」页签内容在别的模块里登记）。
2. 骨架要给「界面插件」页签画角标、在浮岛齿轮上出小点，框架现在没有角标。
3. 从外面打开设置到某一层，现在已经有 `runtime.settings.open(tabId, { path })`，缺的是外面拿得到的页签 id 和「开到某个插件详情」的那一步。

### 接口

`@openatelier/client-core` 的设置页签登记表 `SettingsTabRegistryService` 加：

```ts
/** 左栏页签后面的角标：数字（比如有几个新版本），或者一个红点（出了问题）。 */
export type SettingsTabBadge =
  { readonly kind: 'count'; readonly count: number } | { readonly kind: 'alert' };

/** 角标的信号源：页签内容那边给，框架只负责画。 */
export interface SettingsTabBadgeSource {
  get(): SettingsTabBadge | null;
  subscribe(listener: () => void): () => void;
}

/** 壳子登记的一个系统页签。 */
export interface SystemSettingsTab {
  readonly definition: SettingsTabDefinition;
  /** 在「系统设置」一组里的先后，小的在前。 */
  readonly order: number;
  readonly badge?: SettingsTabBadgeSource | undefined;
}

class SettingsTabRegistryService {
  /** 壳子登记系统页签；返回撤掉登记的函数。调用方是插件（经 `ctx.settingsTabs` 硬调）时报错。 */
  registerSystem(tab: SystemSettingsTab): () => void;
  /** 这个页签的角标；没有时是 `null`。 */
  badgeOf(tabId: string): SettingsTabBadge | null;
  /** 所有系统页签的角标合起来给齿轮用：有红点是 `'alert'`，只有数字是 `'count'`，都没有是 `null`。 */
  systemBadge(): SettingsTabBadge['kind'] | null;
  /** 角标变了就调 `listener`。 */
  subscribeBadges(listener: () => void): () => void;
}
```

`register`（`ctx.settingsTabs.register`，插件用的）不再看登记方的角色：插件登记的一律归「组件设置」。`sdk` 里 `SettingsTabRegistry` 的接口不变，只改 JSDoc 里「设置插件登记的归系统」那句。

`@openatelier/workbench` 导出：

- `installSystemSettings(root, tabs)`：登记四个系统页签和它们用的组件，返回兑现时已经登记好。出错只影响设置的系统组：要的服务没放到根上、登记出错时记一条日志（`settings`），系统组空着，软件照常起来、照常装插件，不会一直等着、也不会白屏——搬之前设置插件出错由加载器隔离，这里保持一样。它是根上的一个 cordis 插件（等 `config`、`themes`、`appearance`、`installedPlugins` 这些服务就绪），没有插件身份，配置的读写按壳子算。入口（`apps/web` 的 `main.tsx`）在装出厂插件之前调。
- `SYSTEM_SETTINGS_TABS`：四个页签的 id；`pluginDetailStep(pluginId)`：往右开到某个插件详情的那一步。外面打开设置写成 `runtime.settings.open(SYSTEM_SETTINGS_TABS.plugins, { path: [pluginDetailStep(id)] })`。

### 代码放在哪

四个页签放进 `packages/workbench/src/settings/system-tabs/`，结构照插件时的样子：`models/`（模型，纯逻辑）、`views/`（只负责画）、`messages.ts`（文案）、`plugins-tab.ts`（「插件」页签单独一个文件，骨架合回时只换它）、`index.ts`（登记）。

- 模型照旧按纯逻辑管：`tsconfig.core.json` 和 lint 的纯逻辑一组加上 `system-tabs/models`，跟插件的 `client/models` 一样不许碰 DOM、React、Node。
- 测试照旧用 `@openatelier/testkit` 测模型：`workbench` 的依赖里加上 `testkit`（只在测试里用），依赖边界规则同步改。
- 组件、页签的 id 照旧是 `openatelier.settings/...`：设置以后改造成系统插件时 id 不用再变，端到端里按 id 打开的地方也不用改。

### 考虑过但没选的

- **新开一个包放四个页签**：依赖跟插件时一模一样，但要多改类型检查面、单测项目、覆盖率、依赖边界、knip 好几处；设置框架本来就在 `workbench`，放在一起归属更清楚。
- **壳子给这个 cordis 插件挂一个假的 `system` 插件身份，照旧走 `ctx.settingsTabs.register`**：等于换个地方装插件，「系统」一组还是靠身份猜；骨架里插件的角色要改成种类，到时还得再拆。
- **角标放进 sdk 的 `SettingsTabDefinition`，插件也能用**：插件怎么往设置里贡献页签要等设置重做定稿再设计（插件机制设计第 14 节），现在只给壳子。

### 怎么验证

见验收记录。

## 已定的默认

维护者已定方向，下面这些按推荐定了：

1. **代码放在 `workbench` 的 `settings/system-tabs/`**，不另开包（理由见「考虑过但没选的」）。
2. **组件、页签 id 不改**，还是 `openatelier.settings/...`。
3. **「插件」页签的列表里少了「设置」那一行**：设置不再是插件。别的照旧。
4. **插件经 `ctx.settingsTabs` 登记的页签一律归「组件设置」**：系统角色的插件也一样（现在有前端半的系统插件只有设置一个）。
5. **角标两种**：数字（蓝色的数，跟搜索命中数分开，搜索时只显示命中数）、红点；浮岛齿轮上只出一个小点，不写数字；浮岛收成圆点时不叠这个点。
6. **四个页签的顺序**写成常量 10、20、30、40，中间留空给以后插进来的系统页签。
7. **改了硬规则第 10 条和插件规范的开头**：「功能组件都做成插件」加上唯一的例外——设置的四个系统页签在壳子里（硬规则第 9 条：规则不适用时改规则本身）。
8. **角标的信号源每次现做一个新对象也行**：界面按「数字是几 / 红点 / 没有」比较，不会一直重画；信号源读的时候出错当没有角标、记一条日志（同一个页签只记一次），只影响角标。
9. **系统页签登记口认的是调用方有没有插件身份**：防误用，不是隔离（插件本来就不是沙箱）；以后要更严，改成只交给 runtime 的句柄。
10. **`system-tabs` 的 import 边界这次不加 lint**：oxlint 的分路径规则是整条替换，要守边界得把纯逻辑组、界面组的 Node、React 限制在三四处重抄一遍；设置改造成系统插件时，插件的依赖边界检查自然管上。

## 验收记录

| 验收标准                       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 四个系统页签不再由插件提供     | `plugins/settings` 整个删掉（`git mv` 到 `packages/workbench/src/settings/system-tabs/`），`plugins/bundled.json` 去掉 `openatelier.settings`；`apps/web/src/main.tsx` 在装出厂插件之前 `await installSystemSettings(…)`。`tests/e2e/canvas-shell/plugins.spec.ts`「出厂插件按出厂清单装上」列出的插件里没有它；`tests/e2e/settings/plugins-tab.spec.ts`「已安装」里没有「设置」那一行                                                                          |
| 样子和行为跟搬之前一样         | 原设置插件的 12 个单测文件原样搬过来全过（只改了文案的导入路径）；`apps/web/src/settings.test.tsx`、`tests/e2e/settings/` 全部（42 个用例，连同冒烟两条）全过，只改了「插件列表里少了设置这一行」的断言。截图对比：同一份临时用例在 `alpha`（961b77f1）和本分支上各截一遍「通用」「外观」「快捷键」「快捷键 › 外壳」「插件」五张，前四张逐字节相同，「插件」只差列表里少了「设置」那一行和顶上的个数（截图不入库）                                              |
| 一个插件都不装时设置照样打得开 | `apps/web/src/settings.test.tsx`「一个插件都没有（需求 0235）」：不装任何插件，⌘, 打开，系统组是四个、按顺序，点开每个都有第一张卡；`apps/web/build.test.ts`「空壳版一个插件都不编进来，设置的四个系统页签照样在」：`OPENATELIER_EMPTY_SHELL=1` 打正式构建，产物里有四个页签 id，没有出厂插件的清单                                                                                                                                                             |
| 登记失败不白屏                 | `packages/workbench/src/settings/system-tabs/install.test.ts`「要的服务没放好：不一直等着，记一条说缺哪几个的日志」「登记出错（装了两次）：第二次记日志……第一次的照旧在」「登记失败时工作台照样画出来：画布在，设置打得开、系统组空着」；`settings-tab-registry.test.ts`「信号源读的时候出错：当没有角标、同一个页签只记一条日志」                                                                                                                              |
| 系统页签的登记口               | `packages/client-core/src/settings/settings-tab-registry.test.ts`：「壳子登记的归系统、按给的顺序排，跟登记先后无关；插件登记的归组件」「插件经 ctx.settingsTabs 登记的一律归组件」「插件经 ctx.settingsTabs 硬调 registerSystem 被拒」「系统页签撤掉登记就没了……id 跟谁撞了都报错」；`packages/workbench/src/settings/system-tabs/install.test.ts`：四个页签按顺序登记好、不靠任何插件；要的服务没放好时马上失败、说缺哪几个；装两次第二次失败、第一次的照旧在 |
| 页签的角标                     | `settings-tab-registry.test.ts`「角标：从信号源现取，信号变了通知……」；`packages/workbench/src/settings/settings-page.test.tsx`「系统页签的角标」：数字、红点、没有，齿轮上的小点和颜色，搜索时让给命中数，信号源每次现做新对象也不一直重画                                                                                                                                                                                                                     |
| 从外面打开                     | `apps/web/src/settings.test.tsx`「壳子从外面打开设置：停在「插件」页签，再往右开到某个插件的详情」：关掉设置后用 `runtime.settings.open(SYSTEM_SETTINGS_TABS.plugins, { path: [pluginDetailStep(…)] })`                                                                                                                                                                                                                                                         |
| 送审前的检查                   | `pnpm check:quick` 全量（改到了 `.oxlintrc.json`）15 项全过；Chromium 端到端 `tests/e2e/settings/` 全组、`tests/e2e/canvas-shell/plugins.spec.ts` 和冒烟两条共 42 个全过（只跑 1 遍）；Mac 客户端 `tests/desktop/settings.spec.ts`、`shortcuts.spec.ts`、`window-chrome.spec.ts` 三组 9 个全过（不显示窗口）。一审改动后，改到的单测（设置、浮岛、`apps/web` 的设置）374 条全过                                                                                 |
