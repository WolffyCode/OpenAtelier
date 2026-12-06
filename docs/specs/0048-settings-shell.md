# 0048 设置的壳子，和组件怎么登记自己的设置

> **状态：** 已完成
> **分支：** `feat/settings-shell`

## 背景

左边窄条最下面的设置图标现在只是个样子。维护者定了设置的方向：

- 设置是单独一页，左边窄条留着；里面是一排固定的卡，点一项在右边开下一张，可以一直往右开；卡不能拖、不能缩放，没有顶部栏。
- 页签分系统的和组件自定义的，页签里放什么、卡怎么摆都由提供方定。卡复用画布卡片的登记。
- 第一步页签只有「通用」「快捷键」，「组件」写「暂时为空」；先把壳子搭好、把组件登记设置的方式定下来，之后再挨个做每个组件的设置。

这份需求做壳子和登记方式。设置的值存在哪、怎么读写不在这里，所以「通用」先只有版本和许可证，「快捷键」先只能看；**没有功能的开关不放上去**。

## 用户场景

1. 用户点窄条最下面的设置，或者按 ⌘,：中间换成设置，左边第一张卡列着「通用」「快捷键」，右边是「通用」的内容。再按 ⌘,、按 Esc 或者点一张画布就回去，画布还是离开时的样子。
2. 用户点「快捷键」：右边先是按所属分的列表（外壳、对话、对话树、文件选择器），再右边是外壳的全部快捷键。点「对话树」，最右边换成对话树的。
3. 用户按 ⌘F 搜「关页签」：结果里写着它在「快捷键 › 外壳」、键是 ⌘W；按 ↩ 跳过去，那一行亮一下。
4. 插件作者给自己的组件加设置：照画布卡片那样登记组件，再登记一个设置页签，写清先摆哪几张卡。用户装上插件，「组件」里就多一项；卸掉就没了。

## 验收标准

### 打开和离开

- [x] 点窄条最下面的设置、按 ⌘, 都能打开；再点设置、再按 ⌘,、点任意画布、按 Esc 回去。一张画布都没有时也能打开。
- [x] 设置开着时顶栏写「设置」，窄条上设置是选中的样子、画布都不是；状态栏的缩略图画的是设置里的卡，点、拖能滚动。
- [x] 回到画布时滚动位置跟离开时一样，卡里没发的字都在。设置开着时画布上的页签是暂停的，跟切到别的画布一样。
- [x] 离开设置再回来，还在原来的页签、开着原来的卡；刷新页面从头来。

### 一排固定的卡

- [x] 左边第一张卡是搜索框和页签，分「系统」「组件」两组；只有「通用」「快捷键」，「组件」下面写「暂时为空」。
- [x] 卡跟画布上的卡是同一个框，没有顶部栏，不能拖、不能缩放；设置里怎么点都不改画布存下来的布局。
- [x] 点一项在它右边开下一张，原来右边的都收掉；右边已经是同一个东西就不重开。
- [x] 往右开五张：最后一张滚进视野、右边留出间距，第一张卡一直钉在左边；点前面卡里的另一项，后面的换掉；Esc 从最右边一张张收，收到页签起始的样子再按就离开设置。
- [x] 一张卡的视图出错、模型建不起来、组件没登记，只在那一张卡里提示，别的照常，跟画布上一样。

### 登记

- [x] 测试用的插件登记三种页签，都照写的摆出来：一张卡；一直往右开；左右两列、一列里上下两张。它们出现在「组件」里。
- [x] 插件卸掉，它的页签没了、开着的卡的模型都销毁；正看着的就回到「通用」。
- [x] 登记方是设置插件的归「系统」，别的都归「组件」，不能自报。
- [x] 写法不对（id、颜色、宽度、一列都没有、一列里没有卡）定义时就报错；同一个 id 登记两次报错。
- [x] 别的插件能打开设置到某个页签、依次往右开到哪一张，并交代提示（比如滚到哪一行）。

### 搜索

- [x] 按名字、键、所在的位置搜，几个词用空格隔开要都对得上；没写搜索内容的页签按页签名也搜得到。
- [x] ↑↓ 挑、↩ 或点一下跳过去，搜索清空，那一行亮一下；没有结果写「没有找到」。

### 按键

- [x] ⌘, 是外壳的快捷键 `shell:openSettings`，⌘F 是 `shell:searchSettings`（只在设置开着时算），都按快捷键模型走，能被覆盖表改掉。
- [x] 设置开着时按 ⌘D、⌘W 这些画布的键：截下、不做事，画布不变，Mac 客户端的窗口不关。
- [x] 设置卡里的组件声明的快捷键，焦点在那张卡里时归它，先于外壳的。
- [x] ↑↓ 在一张卡里走，→ 到右边那张，← 回左边；在文字框里照旧是挪光标。
- [x] 插件弹层、菜单、确认框开着时，Esc 和 ⌘, 先归它们。

### 两个系统页签

- [x] 「通用」：版本、许可证。
- [x] 「快捷键」：按所属列出外壳、组件、弹层声明的全部快捷键和生效的键，内容从登记表来，不另写一份；装上、卸掉插件时跟着变。
- [x] 正式构建里有这两个页签，没有测试用的示例页签。

### 测试

- [x] `pnpm check:merge` 通过；合并后 WebKit 端到端和 Mac 客户端通过。

## 已定的默认

按推荐定的，维护者有不同意见直接改：

- **顶部栏、移动、缩放是不接，不是关掉**：画布的卡框绑着画布的格子、拖动和布局存储。把「框 + 内容区」拆出来两边共用，画布在外面加顶部栏、拖动和缩放；设置的卡不进画布的布局。
- **卡宽分五档**：列表 196、详情 380、预览 400、表单 520、宽表 780 像素，左边第一张 212。固定值，窗口窄了整排横着滚。
- **「系统」里按登记的先后排，「组件」里按页签 id 排**：插件是异步装上的，按登记先后排每次会不一样，跟卡片类型一样的理由。
- **起始的卡由页签的 `columns` 和 `initialPath` 摆**，不在模型的 `start` 里开：`start` 跑的时候框架还认不出是哪张卡发起的。
- **Esc 不收起始的卡**：页签点开时摆的那几张（含 `initialPath` 开的）收掉就剩半页空白。
- **页签自己摆的几列一直在**：从靠左的那列点开，也排在它们全部的右边，不会把提供方摆好的卡收掉。
- **键盘打开时光标放进搜索框**，点图标打开时不动。从搜索结果跳过去以后，焦点跟到那张卡里，方向键接着能用。
- **回到画布时滚动位置按像素还原**：画布模型只记第一列，另外在界面上记着像素；切画布也跟着受益。
- **设置不看画布的只读**：另一个标签页在编辑画布时，这里照样能看、能点设置，它不写画布。
- **界面零件先只做用得到的**：标题、小节、一行设置、列表、列表项、开关。下拉、分段按钮等有真设置要用时再加。
- **版本号是 0.0.0 时写「开发版」**：还没发过版。

## 设计

动到的公开接口：`sdk`（设置页签的登记、打开设置、往右开的规则、快捷键清单）、`ui`（设置的零件）、`client-core`（实现）。

### 怎么写

```ts
const form = defineComponent({
  model: regexSettingsModel,
  views: { web: webView(RegexSettingsView) },
  tab: REGEX_TAB,
});
ctx.components.register(form);

ctx.settingsTabs.register(
  defineSettingsTab({
    id: 'carol.regex/settings-tab',
    title: '正则测试',
    icon: 'braces',
    color: 'purple',
    columns: [{ width: 'form', components: [form.id] }],
  }),
);
```

点一项往右开：列表组件在 `opens` 里写 `{ target: 'next', width: 'form' }`，命令里照常 `ctx.open.request({ kind, target })`；接收的组件照常写 `accepts`、`identity`、`reveal`。

### `@openatelier/sdk`

```ts
// settings.ts
const SETTINGS_CARD_WIDTHS = ['list', 'detail', 'preview', 'form', 'wide'] as const;

interface SettingsTabDefinition {
  id: string; // <插件 id>/<名字>
  title: DisplayText;
  icon: string;
  color: CardColor;
  /** 点开页签先摆的卡：从左到右几列，每列从上到下几张。 */
  columns: readonly { width: SettingsCardWidth; components: readonly string[] }[];
  /** 摆好以后再依次往右开什么。 */
  initialPath?: () => readonly SettingsStep[];
  /** 能被搜到的东西；不写就只搜得到页签名。 */
  search?: () => readonly SettingsSearchItem[];
}
interface SettingsStep {
  kind: string;
  target: JsonValue;
}
interface SettingsSearchItem {
  title: DisplayText;
  /** 在页签里的哪一处，显示在名字下面，也参与搜索。 */
  under?: DisplayText;
  /** 显示在右边，也参与搜索，比如快捷键的键。 */
  detail?: DisplayText;
  path: readonly SettingsStep[];
  hints?: JsonValue;
}

ctx.settingsTabs.register(tab);
ctx.settings.open(tabId, { path, hints }); // 别处打开设置

// open.ts
type OpenDefault = … | { target: 'next'; width?: SettingsCardWidth }; // 不写宽度是 form
// 打开请求被拒的原因多一种 'wrong-place'

// shortcut-catalog.ts
ctx.shortcuts.list(); // 外壳、组件、弹层声明的全部快捷键，按所属分组
ctx.shortcuts.subscribe(listener);
```

- `'next'` 只在设置里有效：画布上的卡发出来拒掉（`wrong-place`）；设置里的卡发 `'new'`、`'bound'` 也一样拒掉。
- 直接摆出来的卡，参数是 `{}`；往右开的卡，参数是 `target` 按接收组件的 `params` 规范化后的值。
- 依次往右开的第一步从起始的卡里找，往后每一步从上一步开的那张卡发起；找的是 `opens` 里声明了这种场景的卡。`hints` 交给最后那张卡的 `reveal`；`path` 是空的就交给起始的、有 `reveal` 的每一张。
- 外壳的快捷键补上显示名。组件、弹层多一个可选的 `name`：快捷键清单里这一组叫什么。不写时组件用指向它的卡片类型的名字，都没有就用 id。

### `@openatelier/client-core`

- `settings/settings-tab-registry.ts`：登记表，从登记方的 fiber 认是不是系统的。
- `settings/settings-page.ts`：`ctx.settings` 的实现。开着没有、正看哪个页签、每个页签开着哪些卡、每张卡的模型。模型挂在工作台的上下文上，不在哪张画布下面，不进存储。
- `ctx.open` 从调用方的 fiber 认出是设置里的卡发起的，就交给设置页往右开，否则照旧交给画布的打开路由。
- `WorkbenchRuntime.tabContent`、`isTabActive`、`retryTab` 对设置里的卡也管用，界面上的内容区两边是同一份。
- `shortcuts/shortcut-catalog.ts`：`ctx.shortcuts` 的实现，读登记表现算。

### `@openatelier/workbench`

- `card/card-box.tsx`：从 `CardFrame` 拆出来的「框 + 内容区」。`card/tab-content.tsx`：从 `TabBody` 拆出来的内容（建模型中、出错、打不开、视图）。画布和设置共用。
- `settings/`：设置页。

### `@openatelier/plugin-settings`

插件 `openatelier.settings`，登记「通用」「快捷键」。版本号、按哪个系统认键由入口经插件参数交给它。

### 考虑过但没选的

- **给 `CardFrame` 加几个关掉的开关**：设置的卡要先变成画布里的卡，宽度按列数跟着窗口变，布局跟着存进画布，拖动、联动、缩略图每一处都要判断「是不是设置」。
- **设置页签塞进 `ctx.cardTypes`**：卡片类型是「新增卡片」宫格里的一格，必须写几列几行；混在一起，设置页签会冒到宫格里去。
- **设置页盖在画布上面、画布不卸**：画布的监听（Esc 还原放大、滚轮、快捷键）都还活着，要一处处加判断。照切画布那样卸掉，状态都在模型里。

### 怎么验证

- `packages/sdk/src/settings.test.ts`：写法的检查。
- `packages/client-core/src/settings/*.test.ts`、`shortcuts/shortcut-catalog.test.ts`：登记、分组、往右开、路径、销毁、暂停。
- `packages/workbench/src/settings/*.test.tsx`：界面、按键、搜索。
- `tests/e2e/settings/`：真实页面上走一遍用户场景；`tests/desktop/shortcuts.spec.ts`：设置开着时 ⌘W 不关窗口。

## 验收记录

`pnpm check:merge` 在分支上跑、合并时钩子核对，合并后的 WebKit 端到端和 Mac 客户端用 `pnpm check:last` 看。

| 验收标准                                                        | 怎么验的                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 点设置、⌘, 打开，再点、再按、点画布、Esc 回去；没有画布也能打开 | `packages/workbench/src/settings/settings-page.test.tsx`「点设置换成设置页……」「⌘, 打开、光标在搜索框里……」「一张画布都没有时也能打开……」「在设置里新建画布……」；端到端 `tests/e2e/settings/settings.spec.ts`「点设置打开、按 ⌘, 回来……」「一张画布都没有时也能打开设置」 |
| 顶栏、窄条、状态栏                                              | `settings-page.test.tsx`「点设置换成设置页……」「状态栏的缩略图画的是设置里的卡……」；`packages/workbench/src/rail/rail.test.tsx`「设置是窄条最下面的按钮……」                                                                                                               |
| 滚动位置、没发的字都在；画布上的页签暂停                        | `settings-page.test.tsx`「回到画布时滚动位置一个像素不差……」；`packages/client-core/src/settings/settings-page.test.ts`「设置开着时画布上的页签是暂停的……」；端到端「点设置打开、按 ⌘, 回来……」                                                                           |
| 离开再回来还在原处，刷新从头来                                  | `settings-page.test.tsx`「离开再回来还在原来的页签……」；`settings-page.test.ts`「离开只暂停……」「换页签时原来那个页签的卡留着、暂停」；刷新从头来：设置页的状态只在内存里，不进存储                                                                                       |
| 两组页签，「组件」暂时为空                                      | `settings-page.test.tsx`「分系统、组件两组……」；`apps/web/src/settings.test.tsx`「只有「通用」「快捷键」……」；端到端「只有「通用」「快捷键」……」                                                                                                                          |
| 同一个框，没有顶部栏，不能拖、缩放，不改画布布局                | `settings-page.test.tsx`「跟画布的卡同一个框……」「Esc 从最右边一张张收……」（比对画布状态是同一个对象）；端到端「点设置打开、按 ⌘, 回来……」比对卡片                                                                                                                        |
| 往右开，原来右边的收掉，同一个东西不重开                        | `settings-page.test.ts`「在发起的卡右边开……」「右边已经是同一个东西就不重开……」「模型在别的页签里看着的时候才回来的打开请求……」                                                                                                                                           |
| 往右开五张，第一张钉住，Esc 一张张收                            | `settings-page.test.tsx`「一直往右开……」「Esc 从最右边一张张收……」；`settings-geometry.test.ts`；端到端「往右开五张……」                                                                                                                                                   |
| 出错只影响那一张                                                | `settings-page.test.tsx`「左右两列、一列里上下两张……」；`settings-page.test.ts`「组件没登记……」「组件跟着插件卸掉……」「模型建不起来只影响那一张，能重试」；端到端「装上一个登记了设置的插件……」                                                                           |
| 三种页签照写的摆，出现在「组件」里；插件卸掉                    | 端到端「装上一个登记了设置的插件……」「往右开五张……」；`settings-page.test.ts`「插件卸掉：页签没了、它开着的卡都销毁……」                                                                                                                                                   |
| 系统、组件由框架认                                              | `packages/client-core/src/settings/settings-tab-registry.test.ts`「设置插件登记的归系统……」                                                                                                                                                                               |
| 写法不对、重复登记报错                                          | `packages/sdk/src/settings.test.ts`；`settings-tab-registry.test.ts`「同一个 id 登记两次报错」                                                                                                                                                                            |
| 别的插件能打开设置到某一张并交代提示                            | `settings-page.test.ts`「从别处打开到某一张……」「路径是空的……」「路径里有一步走不通……」；`apps/web/src/settings.test.tsx`「别的插件能打开设置到某一处」                                                                                                                   |
| 搜索                                                            | `packages/workbench/src/settings/settings-search.test.ts`；`settings-page.test.tsx`「搜索设置」五条；`apps/web/src/settings.test.tsx`「按键搜……」                                                                                                                         |
| ⌘,、⌘F 按快捷键模型走                                           | `packages/sdk/src/shortcut.test.ts`「打开设置是 ⌘,，在设置里搜索是 ⌘F」；覆盖表跟别的外壳快捷键走同一个 `shellBinding`，`packages/workbench/src/canvas/canvas-shortcuts.test.tsx`「覆盖表换了外壳的键……」                                                                 |
| 画布的键截下，Mac 客户端的窗口不关                              | `settings-page.test.tsx`「画布的键截下、不做事……」；`tests/desktop/shortcuts.spec.ts`「⌘, 打开设置；设置开着时 ⌘W 由页面截下……」                                                                                                                                          |
| 设置卡里组件的快捷键先于外壳                                    | `settings-page.test.tsx`「焦点所在的卡声明了同一个键就归它」                                                                                                                                                                                                              |
| 方向键                                                          | `settings-page.test.tsx`「↑↓ 在一张卡里走……」「用方向键走到没露全的卡……」「收掉有焦点的卡……」                                                                                                                                                                             |
| 弹层、菜单开着时先归它们                                        | `settings-page.test.tsx`「外壳的菜单开着时 Esc 先关菜单」；`apps/web/src/settings.test.tsx`「插件弹层盖在设置上……」                                                                                                                                                       |
| 「通用」「快捷键」的内容                                        | `plugins/settings/src/client/models/*.test.ts`；`packages/client-core/src/shortcuts/shortcut-catalog.test.ts`；`apps/web/src/settings.test.tsx`                                                                                                                           |
| 正式构建里有两个系统页签、没有示例                              | `apps/web/build.test.ts`                                                                                                                                                                                                                                                  |
| 长得跟效果稿一致                                                | 测试构建开在 1440 × 900 的窗口里，逐页截图看过：通用、快捷键、搜索、往右开五张、自己摆                                                                                                                                                                                    |
