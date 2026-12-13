# 0270 界面框架插件化：设置的注册机制和新框架

> **状态：** 已完成
> **分支：** `feat/settings-registry`

## 背景

0269 把设置原样搬成了界面系统插件 `plugins/settings/`：还是横排的卡、只有设置自己的四个页签，别的插件进不来。这一份做两件事：

- **注册机制**：设置只管全局公共的部分。别的插件在清单里写 `contributes.settingsTabs`，把自己的页、子页、一节挂进设置，内容由它自己的组件画。设置建左栏、搜索时只读清单，不叫醒插件，点开那一页才叫醒它。
- **新框架**：面板里一次只露一层。左栏分「系统」「组件」「主机」三组，树最多三级；右边顶上一条目录条，它就是这一层的标题。返回有五种：点目录条、⌘[、Esc、鼠标侧键、双指往右滑。搜索、占位都按新样子做。

现有的几页（通用、外观、快捷键、界面插件）先**原样**挂进新框架。新的设置零件和这几页的新样子归 0287，「关于」和「主机 › 概览」归 0288，「界面插件」页的新样子归 0271。

## 用户场景

1. 打开设置，左栏三组。「系统」下面是通用、外观、快捷键，「主机 · 本机」下面是界面插件。点组名进这一组的总览页。点「界面插件」再点一个插件进它的详情：右边整块换成详情，目录条写「主机 · 本机 › 界面插件 › <插件名>」。按 ⌘[、Esc、点目录条的「界面插件」、按鼠标侧键「后退」、双指往右滑，都回到列表，焦点落回刚才点的那张卡。
2. 装了一个带设置的第三方插件：「组件」组里多一页，「主机」组里也可能多一页。搜索能搜到它清单里写的项，这时它还没被叫醒。点开那一页它才起来；它还在起、起不来时，那块画占位，设置别的地方照常。
3. 停用、卸载这个插件，它的页跟着撤；正看着那一页时退回这一组的总览页，并提示一句。以安全模式启动时，第三方插件的页都不出。
4. 本机 host 断了：主机组的页画「本机连不上」的占位，不白屏；系统组、组件组照常。
5. 设置开着时 ⌘[ 是「回上一层」；关着时照旧是画布上的「上一张卡」。

## 验收标准

- [ ] **清单写法**：`contributes.settingsTabs` 放开（不再是保留字段），一条是一个 `SettingsContribution`：`id`、三种位置、`order`、`title`、`icon`、`follows`、`content`、`search`（见设计「清单怎么写」）。打包时原样进产物清单 `registrations.settingsTabs`，单独一栏，不算进 `extensions`，`activationOf` 不为它加 `extension:` 条件。
- [ ] **打包检查**：
  - `id`、`content` 都在自己名下，`content` 是自己登记的组件；
  - `follows` 只有 `kind: 'page'` 能写；
  - 第三方插件（官方、个人）只能在「组件」「主机」组开页，`parent`、`page` 只能是自己的页；
  - 系统插件可以开「系统」组的页，也能挂到设置的页下面；
  - `subpage` 的 `parent`、`section` 的 `page` 是自己的时，必须是同一份清单里写了的页（子页只能挂在页下面，树最多三级）；
  - 打包自动给 `requires.extensionPoints` 补上设置的口子 `openatelier.settings/pages`，版本从设置的源清单读。

  单测覆盖每一条拒法，外加「往系统组插一节被拒」。

- [ ] **注册时再核一次**：设置建登记表时照同样的规矩核每个插件交来的条目。挂到别的插件名下的页，要求那一页是设置开放的页；被拒的条目不进登记表，记一条错误（同一条只记一次）。单测：第三方往系统组插一节被拒；系统插件挂到没开放的设置页被拒；挂到不存在的页被拒。
- [ ] **开放的页 id 表**：设置开放 `openatelier.settings/general`、`openatelier.settings/appearance` 两页给系统插件挂，写进 `docs/plugins.md` 设置那一节，标「只加不改」（改名、删页要涨口子的大版本）。
- [ ] **插件表门面交出清单里的条目**：内核的 `openatelier.shell/plugin-market` 门面加只读的 `settingsTabs()`（原处加，版本不升，见设计「契约版本」），交出登记着的插件各自的条目、种类、名字；插件表变了照常经 `subscribe` 通知。插件表 `PluginTable` 加 `declaredSettingsTabs()`。
- [ ] **安全模式不出、停用卸载撤掉**：不另开门面，靠 host 推给页面的注册表本来就只含装着、启用、没被安全模式挡住的插件（`packages/host-core/src/plugins/plugin-service.ts` 的 `registry()`，用 `shouldRun` 过滤）。端到端用 `--safe-mode` 起测试 host 验第三方的页不出；停用、卸载以后页撤掉；正看着时退回总览页并提示一句。
- [ ] **左栏**：「系统」「组件」「主机」三组，组名能点（进总览页）。
  - 「主机」组名下是一行不能点的「本机」，下面是它的页。
  - 树最多三级（组 › 页 › 子页）。有子页的页能收起展开：当前页的上级自动展开，手动收起展开的记住（只记在这次运行里）。
  - 当前那项亮。
  - 角标照旧（「界面插件」的个数和红点）。
  - 「组件」组没有页时写一行浅灰字。
  - 「agent 插件」灰着、标「以后」。
- [ ] **一次一层**：右边每次只露一层。
  - 往下一层就是 `ctx.open.request`（`target: 'next'`）：把整块换成接收它的组件；上面几层挂着、暂停（`setActive(false)`），不销毁；退掉的那层销毁。
  - 换页从那一页的第一层开始。在深处点左栏正亮着的那项，回到它的第一层。
  - 点树里的子页，一次排好整条路。
  - 关上设置只是暂停，⌘, 再打开还在原来那一层。
- [ ] **一页的第一层**：
  - 页自己的 `content` 在最上面；
  - 下面是插进这一页的节，按 `order` 排，没写的排在后面、按 `id` 排；
  - 再下面是它的子页，每个一行「往下一层的一行」（简单样子：名字加「›」）。
  - 设置自己的「通用」「外观」没有 `content`，原来的内容登记成它们的一节。
  - 这几样竖着排、各按内容长高，整层一起滚，一节不自己滚（组件宿主「按内容长高」的画法，见设计）；往下开的层只有一份内容，照外框画、它自己滚。
- [ ] **目录条**：
  - 高 54，从组起每层一节；第一节带组的图标；当前这节白字加粗、不能点，前面的整节能点，点了直接回到那层。
  - 一节最宽 240，放不下加省略号；超过 4 节时中间几节收成「…」，点它就地列出收起的几节；换了一层、换了页又收回去。
  - 悬停出提示「回到「x」」（`title`），上一节另加「（Esc 或 ⌘[）」。
  - 右头一个小标签写这一页跟谁走：系统、组件组写「跟这台设备走」，主机组写「跟主机走」，悬停写存在哪。总览页、搜索时不出这个标签。
- [ ] **三个组的总览页**：一句话说这一组管什么，下面列它的各页（简单行，点了进那一页）。「组件」组空的时候画虚线框和一句说明。第一次打开设置落在「系统」组的总览页。
- [ ] **返回**：
  - 点目录条上前面任意一节。
  - ⌘[（新命令 `settingsBack`，设置自己的命令，只在设置挂着时登记）：回上一层；在一页的第一层回到组的总览页；在总览页时目录条晃一下。
  - Esc 从里往外退一步：菜单 → 搜索 → 上一层 → 组的总览页 → 关上设置。输入法组字时的 Esc 不算。
  - 鼠标侧键「后退」（`button` 3）：回上一层，一直到总览页；搜索时清掉搜索；在总览页不做事。浏览器自己的后退挡掉。
  - 触控板双指往右滑：这一层跟着手往右挪（手指走 1，它走 0.4），攒够 110 像素松手就回上一层，不够就弹回去。指针下面有还能往左滚的东西时让给它。
  - ⌘, 在哪一层都直接回画布。
- [ ] **动效、焦点**：
  - 进一层从右边 40 像素滑进来，320 毫秒；退一层从左边 32 像素滑回来，200 毫秒；换页、搜索往上 6 像素淡入，220 毫秒；系统开了「减少动态效果」时只淡入淡出。
  - 进去时焦点落在新一层第一个能操作的东西上，一个都没有就落在这一层上。
  - 回来时上一层的滚动位置还原，焦点落在当初点进去的那一行，那一行亮 1.4 秒。
- [ ] **搜索**：左栏顶上，⌘F 聚焦。
  - 搜得到的：页名；设置自己的页交的项（原来各页签的 `search`）；插件清单里写的 `search` 项。搜插件清单里的项时不叫醒插件。
  - 目录条后面多一节「搜索「x」 n 项 ×」。结果按页分组，名字对上的排在前面。左栏写各页的命中数，没命中的淡下去。
  - 点结果：设置自己的项照它的路一层层开到底；插件的项开到它那一页，`hints` 带上搜索项的 `id`。
  - 退出搜索：点目录条前面任意一节、点 ×、Esc、侧键、双指往右滑。
- [ ] **占位**：
  - 插件的页、节还在起：画内核组件宿主的占位（「正在启动 <名字>」），起好了换成内容。
  - 第三方插件起不来：host 把它记成有问题、停掉，它的页跟着撤（同「停用、卸载」），总览页说「起不来，已经停用」、指去「界面插件」看详情（停用、卸载的说「停用或卸载了」），「界面插件」亮红点；设置别的地方照常。
  - 主机组的页在本机 host 连不上时（主机门面说本机不在线）画「本机连不上」，不挂内容、不叫醒插件，往下开的层也一样；连上后自己挂上内容。
  - 主机断着时点搜索结果、开到主机组页的深处：不报错，第一层先等着，连上以后接着开到底、交提示；断着时插进来的节，跟整层一起先等着，不挂不带 `hostId` 的参数。
- [ ] **主机门面**：内核页面侧开 `openatelier.shell/hosts`，只给系统插件，只读：`localId()` 本机是哪台、`state(hostId)` 那台的连接状态、`subscribe`。接口按 `hostId` 写，不写死本机。版本、安全模式、跑着的后台这些概览内容由 0288 往里加。单测：本机断了 id 还在、状态是 `offline`、变了通知；没有主机连接服务时当一台都没连过。
- [ ] **组件宿主按内容长高**：组件宿主门面 `openatelier.shell/components` 的 `ContentSituation` 原处加 `fit`（`frame` 照外框画，默认；`content` 按内容长高，交给视图的 `size.height` 是 0），版本不升；经 `ContentFitContext` 交给视图，`SettingsPane` 按内容长高时不撑满、不自己滚；`CardBox` 原处加 `fit`。不改 `ViewProps`，画布上的卡、第三方视图不受影响。`docs/plugins.md` 写明挂进设置的节按内容长高、`size.height` 不能用。
- [ ] **点开才触发**：清单里的页、节只在打开那一页时才经组件宿主 `mount`，由内核按 `component:` 条件叫醒插件；建左栏、搜索都不叫醒。端到端：打开设置、搜到夹具的项时，夹具插件还没起；点开那一页它才起。
- [ ] **主机组的页拿 `hostId`**：主机组的页，内容的 `params` 是 `{ hostId }`（本机 host 的真 id，不写死）。设置自己的「界面插件」页也这样挂；本机连不上时见「占位」。
- [ ] **sdk**：
  - 删 `SETTINGS_CARD_WIDTHS`、`SettingsCardWidth`、`SettingsColumnSpec`、`assertSettingsCardWidth`、`defineSettingsTab`、`SettingsTabDefinition`、`SettingsSearchItem`、`SettingsDestination`、`SettingsStep`。只有设置在用，挪进设置插件，原处删。
  - `opens` 的 `{ target: 'next' }` 去掉 `width`。
  - 页面侧插件接口还在第 3 级，没发过，不涨级别。
- [ ] **设置入口换成 `open(dest)`**：`openPlugins`、`openPluginDetail`、`installPlugin` 换成一个 `open(dest)`；风险 `safe`，只开到页面和确认那一步，真装一定要在设置的确认卡上亲手点。原处改、版本不升（见设计「契约版本」）；工作台的占位按钮、安全模式页、测试替身和要用它的地方一起改，不留旧方法。
- [ ] **测试夹具** `tests/fixtures/plugins/test-settings-page`（第三方插件，不进 `plugins/`）：
  - 在「组件」组开一页（跟设备走），挂一个子页，往自己的页里插一节；
  - 在「主机」组开一页，画出拿到的 `hostId`；
  - 清单里写几个搜索项。
- [ ] **端到端**：`tests/e2e/settings/settings-page.ts` 的帮手按新框架重写；设置的端到端都改走新框架，附「旧用例 → 新用例」对照表。新加 `settings-registry.spec.ts`：
  - V15：三种位置、`order`、点开才触发、主机组拿到 `hostId`、停用卸载撤掉、`--safe-mode` 不出；
  - V13：左栏三组、目录条一次一层、五种返回、Esc 顺序、⌘, 回画布；
  - V14：搜索搜到清单项、不叫醒插件，点结果排好整条路；
  - V12 那半：设置开着时 ⌘[ 回上一层，关着时 ⌘[ 不归设置；
  - V41 的占位：本机连着以后断了，主机组画「本机连不上」、不叫醒插件，重连后内容自己回来；
  - V42 夹具那半：插件还在起时它的页画占位；起不来时它的页撤掉，别的照常。
- [ ] **删干净**：横排的卡、宽度档位、横滚、缩略图、状态栏和只守它们的单测、端到端都删掉。设置自己的旧页签登记表、`SettingsTabDefinition` 那一套改成新的登记表。
- [ ] 现有单测、端到端（设置、安全模式、界面系统插件）在新框架上照过；Mac 客户端 `settings`、`shortcuts`（⌘, 开设置）、`window-chrome`（开着设置拖窗口）三组照过。报改前改后的条数和 `skip` 数。

## 设计

动了清单、sdk 的导出、插件表门面、设置入口契约，加了主机门面，所以写这一节。

### 清单怎么写

```jsonc
// plugin.json
"contributes": {
  "components": [{ "type": "acme.notes/settings" }, { "type": "acme.notes/sync-settings" }],
  "settingsTabs": [
    {
      "id": "acme.notes/settings",
      "place": { "kind": "page", "group": "components" },
      "follows": "device",
      "title": { "zh-CN": "笔记", "en": "Notes" },
      "icon": "file",
      "content": "acme.notes/settings",
      "search": [{ "id": "font", "title": { "zh-CN": "笔记字号", "en": "Note font size" } }]
    },
    {
      "id": "acme.notes/sync",
      "place": { "kind": "subpage", "parent": "acme.notes/settings" },
      "title": { "zh-CN": "同步", "en": "Sync" },
      "content": "acme.notes/sync-settings"
    }
  ]
}
```

```ts
// protocol：清单里的一条
interface SettingsContribution {
  id: string; // <插件 id>/<名字>
  place:
    | { kind: 'page'; group: 'system' | 'components' | 'host' } // 在某个组里新开一页
    | { kind: 'subpage'; parent: string } // 在某一页下面挂子页
    | { kind: 'section'; page: string }; // 往某一页（或子页）的第一层插一节
  order?: number; // 同一个位置里的先后，小的在前；不写排在写了的后面，按 id 排
  title: DisplayText;
  icon?: string;
  follows?: 'device' | 'host'; // 只有 page 写；不写按组：系统、组件跟设备，主机跟主机
  content: string; // 自己登记的组件 id
  search?: { id: string; title: DisplayText; keywords?: DisplayText[] }[];
}
```

- **为什么不走 `extensions`**：插进别人口子的条目，打包会给 `activationOf` 加 `extension:<口子>` 条件。设置一查登记表，就会把所有贡献方叫醒。所以 `settingsTabs` 单独一栏，跟现在的 `commands` 一样，设置只读这一栏。点开一页时内核挂它的 `content`，由已有的 `component:` 条件叫醒插件。
- **口子还在，只管版本**：设置的清单声明扩展点 `openatelier.settings/pages`（`side: page`，`allow` 三种插件都给，`takeover: never`），契约的条目就是 `SettingsContribution`。贡献方的 `requires.extensionPoints` 由打包自动补上这个口子：装的时候核版本，ctx 也不会以「没有声明」拦下。谁能挂在哪，按位置分，口子的 `allow` 表达不了，由打包检查和注册时的核对管（下一节）。
- **`follows`**：子页、节跟着父页走，写了打包就拒。系统组的页都跟设备走，`group: 'system'` 写 `host` 也拒。

### 谁能挂在哪

| 谁                       | 能开页的组       | `subpage.parent`、`section.page` 能是             |
| ------------------------ | ---------------- | ------------------------------------------------- |
| 系统插件                 | 系统、组件、主机 | 自己的页；设置开放的页（`general`、`appearance`） |
| 第三方插件（官方、个人） | 组件、主机       | 只能是自己的页                                    |

- **打包**（`scripts/plugins/`）：照这张表核。挂到别人名下的，只核「是不是设置名下的」；具体哪几页开放，在注册时核。打包工具不写死设置开放的页，以后加页只改设置一处。
- **注册时**（设置的登记表）：每个插件交来的条目照同一张表再核一次。挂到别人名下的必须是设置开放的页（设置自己的 `OPEN_PAGES` 表，跟 `docs/plugins.md` 那张表一致）。父页不在登记表里（那个插件没装、被拒）的，这一条不出；父页来了它就出。
- **为什么开放的页 id 不放 protocol**：`packages/`、`apps/` 里不许出现具体插件的 id（插件合规检查 `checkPublicSource`）。这张表是设置的承诺，归设置。

### 安全模式、停用、卸载

不另开门面。依据：host 推给页面的注册表 `PluginService.registry()` 只放 `shouldRun` 的插件，安全模式下只剩系统插件（`isHeldBySafeMode`）；停用、卸载的本来就不在候选里。页面的插件表跟着注册表走，`declaredSettingsTabs()` 自然就没有它们。注册表一变插件表就通知，设置重建登记表：

- 正看着的页没了：退回这一组的总览页，总览页顶上说一句「「x」的设置已经撤掉：提供它的插件停用或卸载了。」。
- 那一页挂着的内容随之撤掉。

### 插件表门面加 `settingsTabs()`

```ts
interface PluginMarketApi {
  // 原有的 view、subscribe、call
  /** 登记着的插件在清单里写的设置条目；插件表变了经 subscribe 通知。 */
  settingsTabs(): readonly {
    readonly pluginId: string;
    readonly kind: PluginKind;
    readonly name: DisplayText;
    readonly tabs: readonly SettingsContribution[];
  }[];
}
```

放在插件表门面上：它就是「内核的插件表和市场」，安全模式页和设置共用一份。

### 主机门面

```ts
interface HostsApi {
  /** 本机 host 的 id；还没连上过本机 host 时是 null。 */
  localId(): HostId | null;
  /** 这台主机的连接此刻怎样；没连上过报这个 id 的主机是 undefined。 */
  state(hostId: HostId): HostConnectionState | undefined;
  /** 哪台主机的连接变了、登记或撤掉了主机，就调 listener。 */
  subscribe(listener: () => void): () => void;
}
```

- **为什么要它**：插件表门面的 `view().hostId` 取的是本机那条连接报过的 id，断线以后连接还在（`offline`），id 不变，判不出断线。设置本身就是从本机 host 取的，「从来没连上过」时设置起不来，真会碰到的只有「连着以后断了」。页面插件的 ctx 里没有 `hosts`，所以内核开一个只读门面。
- **规矩跟 `client-config` 一样**：页面侧、只给系统插件；实现转给页面的主机连接服务。连接状态只放这里，插件表门面的 `view` 不加。
- **设置怎么用**：主机组的页对着本机，`localId()` 有、`state` 是 `online` 才挂内容；不然画「本机连不上」。连接一变就重查，连上了把等着的层挂上内容。

### 一页的第一层按内容长高

设置稿要的是「每一层自己竖着滚」，一层是一整块。原来组件宿主只会照外框的大小画（`CardBox` 量出来的大小交给视图），一层里几份内容只能平分高度、各自滚；0282 一往「通用」插画布那一节就会上下各占一半。所以给组件宿主加一种画法：

- `ContentSituation.fit`：`frame` 照外框画（默认，画布的卡都是它）；`content` 按内容长高，外面整块滚。按内容长高时量出来的高就是内容自己的高，再交回给内容会绕成一个圈，所以交 0。
- 组件宿主经 `ContentFitContext` 把它交给视图；`SettingsPane` 按内容长高时不撑满、不自己滚。不改 `ViewProps`，不认它的视图照旧。
- 设置里一页的第一层用 `content`；往下开的层只有一份内容，照旧 `frame`（「界面插件」的步骤卡有一条不动的底栏，内容长了只滚中间，靠的就是照外框画）。

### 一串层

`registry/settings-page.ts` 从「页签 → 几列卡」改成「页 → 一串层」：

```ts
interface SettingsLayer {
  // 一层
  readonly id: LayerId;
  readonly kind: 'page' | 'subpage' | 'pushed';
  readonly contents: readonly SettingsContent[]; // 第一层是页的 content 加插进来的节；往下开的层只有一份
}
interface SettingsPageState {
  readonly isOpen: boolean;
  readonly where: { kind: 'overview'; group: SettingsGroup } | { kind: 'page'; pageId: string };
  readonly layers: readonly SettingsLayer[]; // 当前页开着的层，最后一层露着
}
```

- 换页从那一页的第一层开始；关上设置再打开，还停在原来那一层。
- 一层里的每份内容经组件宿主 `mount`。只有最后一层的内容 `setActive(true)`，上面几层暂停但不撤。
- `ctx.open.request`（`target: 'next'`）在发起的那份内容所在的层之后开一层：后面的层先撤掉，再挂上接收这种场景的组件。`locate`、`focus`、`reveal` 照旧，按层找。
- 往外退（`back`、`backTo(level)`）撤掉退掉的层。退到第一层以外就回到组的总览页。
- `open(pageId, { path, hints })`：从那一页的第一层照 `path` 一层层开下去，`hints` 交给最后一层的 `reveal`。

### 设置入口 `open(dest)`

```ts
type SettingsEntryDestination =
  | { readonly to: 'plugins'; readonly hostId?: HostId }
  | {
      readonly to: 'plugin';
      readonly pluginId: string;
      readonly install?: boolean;
      readonly hostId?: HostId;
    };

interface SettingsEntryApi {
  isOpen;
  subscribe;
  toggle;
  close;
  badge;
  subscribeBadge;
  reportAnchor; // 跟 1.1 一样
  /** 打开设置到某处；`install` 时在这一下里发「装」，再开到它的详情和确认那一步。真装要在确认卡上亲手点。 */
  open(dest: SettingsEntryDestination): Promise<void>;
}
```

- 内核、工作台不能写设置的页 id（同上，不认识具体插件），所以 `dest` 写的是「去哪」：「界面插件」页、某个插件的详情。以后「检查更新…」开到「关于」（0288），在这里加一种 `to`，只加不改。
- `install: true` 跟原来的 `installPlugin` 一样，在你点的那一下发「装」，确认卡出在设置里，要你亲手点确认；所以 `open` 归 `safe`。
- 删了方法，用它的几处（工作台的占位按钮、`withSettingsOrSafeMode` 的调用方、安全模式页、测试替身）一起改。

### 契约版本

上次发版 app-v1.0.0-beta 时页面侧插件接口是第 2 级，还没有 `settings-entry`、`plugin-market` 这些页面侧契约。之后新加的契约，下次发版前改了一律原处改、不升号（规矩写进 `docs/development.md`「协议变更」，这一份加的）。所以 `settings-entry` 删方法、`plugin-market` 加方法都不动版本号（还是 1.1、1.0），`requires` 里写的版本也不动；页面侧插件接口级别不涨（第 3 级还没发过）。

### 设置自己的页

| 页 id                             | 组   | 内容                                                                         |
| --------------------------------- | ---- | ---------------------------------------------------------------------------- |
| `openatelier.settings/general`    | 系统 | 没有 `content`；原来的「通用」组件登记成一节（`order` 10），含「打开时显示」 |
| `openatelier.settings/appearance` | 系统 | 没有 `content`；原来的「外观」组件登记成一节（`order` 10）                   |
| `openatelier.settings/shortcuts`  | 系统 | 原来的速查当 `content`，点一处往下一层开它的表                               |
| `openatelier.settings/plugins`    | 主机 | 原来的「界面插件」列表当 `content`；详情、步骤、日志往下一层                 |

节之间留空，画布、侧边栏以后插进来不用挪别人。

### 占位

- 插件的内容还没起来：内核组件宿主的 `render` 已经按插件到了哪一步画占位（正在启动、起不来……，带「看详情」）。设置直接用它，不另画一套。「看详情」开到它在「界面插件」里的详情，那里能退回、重装，就是设置稿说的「恢复插件…」那条路。
- 第三方插件起不来：host 照插件仓的规矩把它记成「有问题，已停用」，注册表里没了它，它的页跟着撤（跟停用一样）；「起不来」的占位只在 host 停掉它之前一闪。
- 本机 host 连不上（主机门面说本机不在线）：主机组的页不挂内容，设置画「本机连不上」一块（带一句为什么）；连上后自动换成内容。

### 按键

- ⌘[ `settingsBack`、⌘F `searchSettings` 是设置自己的命令，只在设置挂着时登记进内核的命令表。设置开着时画布的键由内核截下，所以 ⌘[ 不会同时是「上一张卡」。
- Esc、鼠标侧键、双指往右滑由设置在面板上听。

## 跟方案的出入

跟界面框架插件化实现方案、设置稿不一样的地方，做的时候定的：

- **没写 `order` 的按 `id` 排**，不按标题：登记表不知道用的是哪种语言，排不了标题。
- **撤页的提示画在总览页上**：正看着的页被撤掉，退回总览页、顶上说一句；内核的通知只有「操作没成功」那一种，不借它。
- **目录条按节数收**：超过 4 节时收中间几节，不按宽度量；点「…」就地展开，不弹列表，换了一层、换了页收回去。
- **口子的 `allow` 不按位置写**：方案第 2.6 节写的是按位置写 `allow`。`allow` 只能按插件种类分，表达不了「第三方只能进组件组、主机组，只能挂自己的页」，所以三种都给，谁能挂在哪由打包检查和注册时的核对管（设计「谁能挂在哪」）。
- **悬停提示用 `title`**：`ui` 里还没有悬停提示的零件，出提示的快慢由浏览器定，不是设计稿写的 0.3 秒。
- **⌘[ 是设置自己的命令** `settingsBack`（设置插件的 `page/settings-commands.ts`），不放进 sdk 的 `shortcut.ts`：只有设置用它，只在设置挂着时登记。
- **第一次打开落在「系统」组的总览页**，不是直接进「通用」。
- **主机那一行先写「本机」**：主机名归 0288。
- **插件没起来的占位用内核组件宿主那一套**，设置不另画。
- **主机门面从 0288 提前到这一份**：插件表门面的 `view().hostId` 断线以后还在，判不出断线（见设计「主机门面」）。这一份只放连接状态，概览内容 0288 往里加。
- **设置入口、插件表门面原处改、不升号**：上次发版以后新加的契约，下次发版前改了一律原处改（规矩写进 `docs/development.md`「协议变更」）。
- **第三方插件起不来时它的页撤掉**，不是一直画「起不来」的占位、还搜得到：host 照插件仓的规矩把起不来的插件记成有问题、停掉，注册表里没了它。「界面插件」亮红点，从那里看详情、重装。

## 合进 alpha 以后

- **软件为什么还能用**：设置换成新框架，原来四页原样挂在里面，入口、面板、⌘, 照旧；还没有插件往设置里注册（画布、侧边栏的节在 0282），组件组是空的。
- **5173 上能看到什么**：新的设置框架（左栏三组、目录条、一次一层、五种返回）；页里的行还是原来的样子。

## 留给后面的

- 设置零件和通用、外观、快捷键的新样子：0287。「关于」（软件更新）、「主机 › 概览」、主机名、主机门面里的概览内容（版本、安全模式、跑着的后台）：0288。「界面插件」新样子（已安装、插件市场两个子页）：0271。画布、侧边栏往设置注册的节：0282。
- 左栏各页的蓝点、黄点（改过的设置、软件更新）：跟各页的新样子一起（0287、0288）。
- 左栏「本机」那一行的状态点断线时不变：跟主机概览一起（0288）。
- 停用原因 `problem`（起不来自动停的）在设置里好几处直接写字面值：0271 改「界面插件」时收成一份常量。
- 插件页想自己退一层的 `depth.pop`：有插件要时再加。
- 多主机：主机组下面的主机选择，等内核能连几台再做；页拿 `hostId` 的口子这一份留好了。

## 验收记录

| 验收标准                         | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清单写法                         | `protocol` 的 `settings-contribution.test.ts`、`plugin-manifest.test.ts`（`settingsTabs` 放开、单独一栏）；`scripts/plugins/product-manifest.test.ts`（原样进 `registrations.settingsTabs`、不算进 `extensions`、`activationOf` 不加 `extension:`）；夹具打出的产物清单里 `activation` 只有 5 条 `component:`                                                                                                                                                                                                                                                                                                                                                                |
| 打包检查                         | `product-manifest.test.ts` 每条拒法各一条（`id`、`content` 不在自己名下，`follows` 写在子页、节上，第三方在系统组开页、挂到别人的页、往系统组插一节，子页挂在子页下），加自动补 `requires.extensionPoints`（版本从设置的源清单读）                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 注册时再核一次                   | `settings-registry.test.ts`：第三方往系统组插一节、在系统组开页被拒，同一条只记一次；系统插件挂到没开放的设置页、挂到不存在的页被拒；父页不在表里的子页、节不出                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 开放的页 id 表                   | `registry/settings-definitions.ts` 的 `OPEN_PAGES`，`docs/plugins.md`「往设置里挂页」的表，标「只加不改」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 插件表门面交出清单里的条目       | `kernel-facades.test.ts`：`settingsTabs()` 交出登记着的插件的条目、种类、名字；版本不升（`shell-page-contracts.ts`、设置清单 `requires` 都是 1.0）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 安全模式不出、停用卸载撤掉       | 端到端 `settings-registry.spec.ts` 的三条 V15：经 host 的插件服务停用、卸载夹具，它的页撤掉、正看着时退回总览页说一句；`--safe-mode` 起的 host 上夹具的页不出、清单项搜不到；单测 `settings-page.test.ts`「插件的页停用、卸载时撤掉」                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 左栏                             | 页面测试 `page/settings-page.test.tsx`「三组…」「角标…」；端到端 `settings.spec.ts`「左栏三组」、`settings-registry.spec.ts`「点左栏的子页一次排好整条路」（收起展开）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 一次一层                         | `registry/settings-page.test.ts`「往下开一层…」「从同一项再开一次…」「打开子页一次排好整条路」「第一次打开在系统组的总览页…关上再开还在原来那一层」；端到端 V13「⌘, 在哪一层都回画布，再打开还在原来那一层」                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 一页的第一层                     | `settings-page.test.ts`「一页的第一层：自己的内容在上，插进来的节按 order 排」；端到端 V15：夹具的页自己的内容在上，两节按 `order`（跟 `id` 的先后反着）排，子页一行在下面；按内容长高（一审 S1）：`settings-page.test.tsx`「页自己的内容加四节：竖着排、各按内容长高，整层一起滚、各节不自己滚；节里的视图不看高度也画全了」「往下开的层只有一份内容：照外框画」，端到端 V15 核夹具页三份内容的卡框都不到这一层高的三分之一（原来平分，各占三分之一）                                                                                                                                                                                                                       |
| 目录条                           | `page/settings-page.test.tsx`「目录条从组写起，右头写跟谁走」「目录条太长时中间收成「…」」；端到端 V15、V13 核目录条各节的字、「跟这台设备走」「跟主机走」；「…」点开以后再往下开一层又收起（一审 S4，做过变异）                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 三个组的总览页                   | `settings-page.test.tsx`「点组名进总览页」；端到端 `settings.spec.ts` 核系统组总览页的说明和各页，V15 核组件组总览页列出夹具的页、停用后画空的说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 返回                             | 页面测试五种各一条（目录条、⌘[、Esc 顺序、侧键、双指往右滑）；端到端 V13 两条在真页面上走一遍：点目录条前面一节、⌘[（在总览页目录条晃一下）、侧键、双指往右滑、Esc 从里往外退到关上                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 动效、焦点                       | `settings-page.test.tsx`「点目录条前面那一节退回去，焦点落回点进去的那一行」「在第一层回到总览页、焦点在那一页的那一行」；端到端 V13 核焦点落回「夹具同步」那一行。动效时长靠代码里的常量，没有单测                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 搜索                             | `page/settings-search.test.ts`、`settings-page.test.tsx` 搜索四条；`settings-registry.test.ts`「插件的搜索项静态读清单」；端到端 V14：按清单里的关键词搜到夹具的项，这时夹具一次都没被 import，回车开到那一页、夹具收到 `hints.search` 是 `font`；目录条上搜索那一节的 × 清掉搜索、光标回搜索框（一审 S3）                                                                                                                                                                                                                                                                                                                                                                   |
| 占位                             | 端到端 V42 两条：夹具的 `page.js` 压着不给时那一页三份内容画「正在启动 设置页夹具」，放行后换成内容；起不来时 host 停掉它，页撤掉、「界面插件」亮红点，别的页照常；V41 见下；起不来被停的撤页提示说「起不来，已经停用」，停用的照旧说「停用或卸载了」（一审 S2，端到端 V42、V15 各核一种）                                                                                                                                                                                                                                                                                                                                                                                   |
| 主机门面                         | `kernel-facades.test.ts` 两条（本机断了 id 还在、状态 `offline`、通知；没有连接服务）；`kernel-contracts.test.ts` 页面侧契约表加了 `hosts`、只给系统插件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 组件宿主按内容长高               | ui `content-fit.test.tsx` 两条（照外框画时内容自己滚、交量出来的高；按内容长高时卡框长高、外面滚、设置零件不自己滚、交的高一直是 0）；`components-service.test.tsx`「画内容时把照外框画还是按内容长高交给视图；不写是照外框画」；撤掉组件宿主套的 context 就挂；按内容长高时里面 `position: sticky` 的东西钉在外面滚的那一层（复审 M2，`content-fit.test.tsx`，改之前挂）                                                                                                                                                                                                                                                                                                    |
| 点开才触发                       | 端到端 V15、V14、V41 数夹具 `page.js` 被 import 几次：建左栏、开组件组总览页、搜到清单项、主机断着开主机组的页时都是 0，点开那一页才 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 主机组的页拿 `hostId`            | `settings-page.test.ts`「主机组的页对着本机 host」；端到端 V15 夹具的主机页画出的就是测试 host 的 `hostId`；V41 本机连着以后断了画「本机连不上」、不叫醒夹具，「界面插件」页一样，系统组照常；重连后内容自己挂上，挂着内容时再断一次、再连上照样（断线靠经 `routeWebSocket` 掐断页面到 host 的套接字、拒掉重连）；往下开了一层再断线，露着的那层也画占位（一审 M1，`settings-page.test.tsx`，撤掉修复就挂）；断着时开到主机组页的深处不报错、连上接着开到底交提示，断着时插进来的节整层先等着（一审 S12，`settings-page.test.ts` 两条，撤掉修复都挂）                                                                                                                        |
| sdk                              | `pnpm typecheck` 过；`sdk/src/settings.ts` 和它的单测进了废纸篓，`opens` 的 `next` 不带 `width`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 设置入口换成 `open(dest)`        | `settings-entry-of.test.ts`（`install` 只发 install、不发 confirm）、`settings-entry-access.test.ts`、`safe-mode-page.test.tsx`、`blank-tab.test.tsx`、`tab-body.test.tsx`；端到端 `demo-card-lifecycle.spec.ts`「点卡上的『安装』打开到设置里装的那一步」、`plugins-tab.spec.ts`「去装插件」                                                                                                                                                                                                                                                                                                                                                                                |
| 测试夹具                         | `tests/fixtures/plugins/test-settings-page`；打包单测「仓库里的界面系统插件打得出包」守着设置插件自己（撤掉 412130b0 的修复它就挂）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 端到端                           | 下面的表                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 删干净                           | 横排卡、宽度档位、横滚、缩略图、状态栏和只守它们的单测、`settings-tab-registry`、`settings-geometry` 及其单测都进了废纸篓；`docs/plugins.md` 里横排卡、档位、「插件还不能往设置里加页签」的说法删了                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 现有单测、端到端、Mac 客户端照过 | 单测静态数（`*.test.ts(x)` 里行首的 `test(`、`it(`，含 `.each`、`.skipIf`）：alpha 3a71d482 3285 → 分支 3282（`plugins/settings` 257 → 244、`sdk` 185 → 178 是删掉的横排卡、宽度那些；`client-core` +3、`protocol` +6、`scripts/plugins` +5、`ui` +2、`workbench` +1），`skip`、`skipIf` 3 → 3。端到端 220 → 230（加 `settings-registry.spec.ts` 10 条）。一审返修后：`pnpm test:e2e tests/e2e/settings tests/e2e/safe-mode tests/e2e/plugins tests/e2e/appearance/shell-tokens.spec.ts tests/e2e/canvas-shell` 183 条全过（动了组件宿主，加跑 canvas-shell 组）；Mac 客户端 `pnpm test:desktop` 的 `settings`、`shortcuts`、`window-chrome` 3 + 5 + 3 = 11 条全过，条数没变 |

端到端改走新框架，旧用例 → 新用例：

| 文件                                                       | 条数         | 怎么改的                                                                                                                     |
| ---------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `settings/settings.spec.ts`                                | 7 → 7        | 「系统组是通用、外观、快捷键、插件」改成「左栏三组」：第一次打开落在系统组总览页，主机组是「界面插件」，组件组空着；别的原样 |
| `settings/appearance-tab.spec.ts`                          | 6 → 6        | 点左栏「外观」（原来点页签），按层找（原来按卡）；搜索结果在「搜索结果」那一块                                               |
| `settings/appearance.spec.ts`                              | 2 → 2        | 原样过                                                                                                                       |
| `settings/saved-settings.spec.ts`                          | 8 → 8        | 改语言、打开时显示、后台断了三条先点左栏「通用」（第一次打开落在总览页）；改快捷键的按层找                                   |
| `settings/plugins-tab.spec.ts`                             | 6 → 6        | 「插件」页改名「界面插件」、在主机组；卸载那条一次只露一层，退回列表才看得见「卸载了」那句                                   |
| `settings/ui-system-plugins.spec.ts`                       | 1 → 1        | 「插件」改成「界面插件」                                                                                                     |
| `settings/settings-registry.spec.ts`                       | 0 → 10       | 新加：V15 三条、V13 两条、V14、V12、V41、V42 两条                                                                            |
| `appearance/shell-tokens.spec.ts`                          | 2 → 2        | 打开设置的一页走新帮手                                                                                                       |
| `plugins/demo-card-lifecycle.spec.ts`、`demo-card.spec.ts` | 5 → 5、5 → 5 | 按层找；数 `page.js` 的帮手改用按插件 id 的 `page-file-imports.ts`                                                           |
| Mac 客户端 `settings.spec.ts`                              | 3 → 3        | 打开落在系统组总览页，先点左栏「通用」「快捷键」；Esc 多一步回到总览页                                                       |
