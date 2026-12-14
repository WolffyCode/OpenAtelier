# 插件规范

所有功能组件都是插件，自带的和第三方的用同一套写法：agent对话树、agent对话框、文件选择器都是这样登记进来的，以后的目录树、编辑器、终端、Git 也一样。外壳只提供能注册的位置，不认识任何具体的组件。设置自己也是插件：界面系统插件 `plugins/settings/`（担 `settings` 角色，提供设置入口契约、挂进面板层，[specs/0269](specs/0269-ui-settings-plugin.md)），设置自己的页「通用」「外观」「快捷键」「界面插件」在它里面；别的插件在清单里把自己的页、子页、一节挂进设置，内容由它自己的组件画（下面「往设置里挂页」，[specs/0270](specs/0270-ui-settings-registry.md)）。

目录怎么分见 [architecture.md](architecture.md#插件的结构)，这里讲一个插件怎么写、能注册到哪些位置、以后怎么加新的位置。

## 一个插件长什么样

一个插件 = 一个目录 + 一张清单 `plugin.json` + 前端部分（`src/client/index.ts`）、后台部分（`src/host/index.ts`）、两侧共用的声明（`src/shared/index.ts`），都可以没有。插件是谁、什么版本、贡献了哪些组件、要用和提供哪些服务、开了和插了哪些口子都写在清单里（下面「清单 plugin.json」）；两侧入口都只导出一个 `apply`：

```ts
import type { PagePluginContext } from '@openatelier/sdk';

/** 只收 ctx 一个参数，不收入口传的选项；同步登记、不 await。 */
export function apply(ctx: PagePluginContext): void {
  // 画布上的卡：组件的模型类型 id 要先写进清单的 contributes.components
  ctx.components.register(regexCard);
  ctx.cardTypes.register(regexCardType);
}
```

- **只导出 `apply`。** 加载器按清单给插件的 fiber 起名，id 只有清单一个出处；ctx 上的成员在 `apply` 之前都由加载器挂好，不用声明要哪些（需求 0252）。
- **两侧 ctx 各有哪些**（sdk 的 `PagePluginContext`、`HostPluginContext`）：都有 `self`（自己的 id、完整版本号）、`app`（软件的版本、通道、这一侧的插件接口级别、键盘按哪个系统认）、`services.use`、`extensions`；前端部分另有 `components`、`cardTypes`；后台部分另有 `services.provide`、`config`（这台 host 的配置）、`secrets`、`paths`。
- **卡片的模型、视图拿的是画布的 ctx**，不是插件的 ctx：`hosts`、`clipboard`、`config`、`state`、`open` 这些都在上面，不用声明。前端部分在 `apply` 里拿到的服务门面，交给自己的模型、视图用（回声卡把门面放进 `links` 交给视图）。

## 插件目录规范

```text
plugins/<名字>/                  名字是插件 id 中点后面的部分
├── plugin.json                  清单是 id、版本的唯一出处
├── package.json                 @openatelier/plugin-<名字>，不写 version
├── README.md                    职责和需求文档入口
├── src/
│   ├── client/index.ts          前端部分，只导出 apply
│   │   ├── models/              纯模型，单测写在源码旁
│   │   └── views/               视图和 CSS Modules
│   ├── host/index.ts            后台部分，只导出 apply
│   └── shared/index.ts          两半共用的契约和声明
├── i18n/                        defineMessages，中英文键相同
├── assets/                      有静态资源才建，通过 import 引用
└── e2e/                         插件自己的端到端测试
```

只建用得到的半边；建了 client、host、shared 目录就要有对应的 `index.ts`。示例第三方插件放在 `tests/fixtures/plugins/<名字>/`，规则相同。原样打包分发的第三方素材（图标、字体这类，不管是拷进仓库的还是从 npm 包里取的）把许可写在插件目录的 `THIRD_PARTY_NOTICES.md`；npm 库的代码许可由应用构建时统一收集（还没做，需求 0124 记下）。

- **插件状态在 `apply` 内创建，跟着 fiber 走**，不放模块顶层；需长期保留的状态用配置或状态服务。
- **登记都在 `apply` 里一次完成**，不等 host 连接、不延迟到回调。以后构建只调用 `apply` 来记录登记，晚登记会让确认页和插件详情缺项。这两条由作者自查。
- 一插件只有一个前端入口、一个后台入口；要单独区分版本的功能拆成插件。
- 要用别人的服务、口子写进清单的 `requires`（`services`、`extensionPoints`），自己名下的不用写；没写就用，`ctx.services.use`、`ctx.extensions.read`、`contribute` 当场抛「没有声明」。
- 配置从 `src/shared/index.ts` 导出 `config`，分类名等于自己的完整插件 id；核心短名只能由核心声明。当前未接入配置加载的插件不必建这一项。声明必须能静态核对：入口直接导出、按名字导出本地定义或导入值、从 shared 内的相对文件按名字重导出都支持（含别名）；值必须直接调用 `defineConfig({ … })`，顶层 `category` 用字面量或同文件顶层 const 字面量，允许 `as const`。不执行工厂函数、计算或跨文件分类名常量；核对不了时报「无法静态核对 config」。不支持星号导出；分类只在 shared 声明，一个插件只有一类，嵌套 schema 的 category 字段不受此规则约束。

### 检查和存量基线

`pnpm check:plugins` 随 `pnpm check` 和快检运行：`plugins/`、`tests/fixtures/plugins/` 下的目录按第 2 版源清单核（protocol 的 `sourceManifestSchema`，目录名要是 id 的名字段，id 不重，`package.json` 不写 `version`）；源码查入口全局、浏览器存储、平台信息、剪贴板。能 import 什么由 `check:deps` 管，组件和别的登记由打包时的记录核（需求 0241）。

扫描时跳过不含任何仓库文件（已跟踪或没被忽略的新文件）的目录，其余目录仍按插件检查，没有第 2 版清单照常报错。

**卸载了的插件**放在仓库根的 `uninstalled-plugins/`（需求 0253）：第 1 版的 6 个插件和只属于它们的测试，加上等设置的扩展机制重写的设置页签旧测试，还有从真实代码里挪出来、只为它们存在的壳子代码（`related-src/`，需求 0261），代码原样留作参考，不维护、不保证能编过，不在 pnpm 工作区里，各项检查、测试、打包、开发 host 都不碰它。重做某个插件时从那里取，照第 2 版写进 `plugins/<名字>/`，取完删掉那边的目录；细则见目录里的 README。

源码检查不执行插件：通过词法扫描排除注释，字符串中的示例代码不算能力访问。动态拼接、别名传播、从 navigator 解构属性仍需自查，不把静态检查当隔离机制。词法扫描依赖 `typescript/unstable/ast`，升级 TypeScript 时要复验源码扫描测试。

公共层检查只扫 `packages/*/src`、`apps/*/src` 的 TS/TSX 字符串和导入，禁止写实际清单中的插件 id、其类型 id 和插件包名。测试、测试夹具、testkit、注释不扫描；核心类型 id 和单独的命名空间前缀不算插件。

现存违规在 `scripts/plugins-baseline.json` 按「规则|文件 → 处数」登记，仅允许下降。新增、增多报错；修掉后运行 `pnpm check:plugins --lower-baseline` 下调，命令不会增加额度。

### 创建骨架

```sh
pnpm new:plugin sample --author alice --spec 0120
pnpm install
```

作者必须显式指定，生成 `plugins/sample/`，插件 id 为 `alice.sample`。`--spec` 可选，给了才创建需求文档空模板；已有目录、已占用的编号不会覆盖；名称沿用 SDK 的插件 id 规则，`openatelier.core` 是核心保留身份，不能生成插件。骨架含第 2 版源清单（版本号、接口级别由打包算，不写）、最小卡片、字典、模型单测、类型检查配置和可入库的 e2e 说明；全部生成文件使用工作区 Prettier 配置格式化；按提示更新锁文件，和骨架一起提交，再交给组件开发分支。

## 清单 plugin.json

每个插件根目录一份源清单，手写、入库，第 2 版（需求 0238）；字段、规矩只在 protocol 的 `sourceManifestSchema` 一处。`packages/sdk/plugin.schema.json` 是它的 JSON Schema，给编辑器补全用（改了源清单的声明跑 `pnpm write:plugin-schema`）。版本号、接口级别、文件指纹由打包算，写进产物清单（见下面「第 2 版：插件包和打包命令」）。

```jsonc
{
  "formatVersion": 2,
  "id": "carol.regex", // <作者>.<名字>，目录名就是 . 后面那段；openatelier. 开头要有我们的签名
  "name": { "zh-CN": "正则", "en": "Regex" },
  "description": { "zh-CN": "试正则表达式", "en": "Try regular expressions" },
  "icon": "braces", // @openatelier/ui 图标表里的名字，见下面「图标」
  "categories": ["tools"], // 市场分类，最多两个
  "contributes": { "components": [{ "type": "carol.regex/tester" }] },
}
```

- **插件的种类**：`kind: "system"` 只给我们签名、总清单也写着系统的插件；不写就是自定义插件，有我们的签名算官方，没有算个人。开发版里的仓库插件免签名，种类照清单写的算（下面「插件怎么装上」）。
- **不认识的字段**：打包时报错，装、导入时放过；`x-` 开头的留给作者和工具。保留字段写了就是清单写错。
- 插件的 `package.json` 不写 `version`；软件的版本号按 Git 历史算，见 [releasing.md 的版本号](releasing.md#版本号)。
- **命令** `contributes.commands`：每条 `{ id, title, keys?, layer?, appMenu? }`，插件代码没跑也登记进快捷键页、键先占好（跟已经占着的撞了就不占、标「没绑上」）。`layer` 写 `global`（在哪都能按，不写就是它）或 `card`（只对当前卡）。`appMenu` 写 `zoomIn`、`zoomOut`、`zoomReset` 之一，表示这条命令要从 Mac 客户端应用菜单的那一项手里把键截下来；只有按键既是这条命令此刻的键、又是那一项菜单本来的键（⌘= ⌘+、⌘-、⌘0）才截，别的键照旧给菜单（需求 0281）。

## 能注册到哪些位置

| 位置                           | 怎么注册                                                                                                                                                                                                                                                                                     | 例子                                                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 组件：一张卡里的内容           | `ctx.components.register(defineComponent(…))`                                                                                                                                                                                                                                                | `tests/fixtures/plugins/test-echo-card`、`tests/fixtures/plugins/test-cards`    |
| 「新增卡片」宫格里的一格       | `ctx.cardTypes.register(defineCardType(…))`                                                                                                                                                                                                                                                  | `tests/fixtures/plugins/test-echo-card`                                         |
| 快捷键                         | 写在组件的 `shortcuts` 里；自动出现在设置的「快捷键」里，用户能改                                                                                                                                                                                                                            | `tests/fixtures/plugins/test-cards`                                             |
| 在画布上哪都能按的快捷键       | `ctx.shortcuts.register({ id, title, keys, run })`，列在设置「快捷键」的外壳那一组，跟外壳的键一起查冲突                                                                                                                                                                                     | —                                                                               |
| 页签右键菜单的中间那段         | 写在组件的 `menus` 里，规矩见下面「右键菜单」                                                                                                                                                                                                                                                | `tests/fixtures/plugins/test-cards`                                             |
| 点一项打开别的东西，或者接住它 | 写在组件的 `opens`、`accepts` 里，模型的命令里调画布 ctx 的 `ctx.open.request`                                                                                                                                                                                                               | `tests/fixtures/plugins/test-cards`                                             |
| 后台服务                       | 后台部分 `ctx.services.provide(契约, 实现)`；服务名写成 `<插件 id>/<名字>`，名字用短横线写法，契约要写版本（`大.小`）、放在 `src/shared/`，清单 `provides.services` 里声明，见下面「服务」                                                                                                   | `tests/fixtures/plugins/test-echo`、`tests/fixtures/plugins/demo-backend`       |
| 往别人开的口子里插一条         | 清单 `contributes.extensions` 写静态部分，`apply` 里 `ctx.extensions.contribute(口子, 条目)` 交运行时部分，见下面「扩展点」                                                                                                                                                                  | `tests/fixtures/plugins/test-echo-card`、`tests/fixtures/plugins/greeter-takes` |
| 插件自己的状态                 | 在 `shared/` 导出 `states`（`defineState` 造的声明的数组）；模型用画布 ctx 的 `ctx.state`，后台部分用状态服务 `openatelier.shell/state`                                                                                                                                                      | `tests/fixtures/plugins/demo-backend`                                           |
| 设置里的一页、子页、一节       | 清单 `contributes.settingsTabs`，内容是自己登记的组件，见下面「往设置里挂页」                                                                                                                                                                                                                | `tests/fixtures/plugins/test-settings-page`                                     |
| 主题                           | `ctx.themes.register(defineTheme(…))`，每套一种明暗，颜色令牌要给全（清单是 sdk `theme.ts` 的 `THEME_COLOR_NAMES`，0287 删了旧外壳的 `project-tint`、`canvas-edge`；`OPTIONAL_THEME_COLOR_NAMES` 里的可以不给，用同一种明暗的内置主题那一份）；`appearance.json` 的 `theme` 写它的 id 就用上 | 外壳的两套内置主题（`packages/client-core/src/appearance/themes/`）             |

主题（`ctx.themes`）、画布上哪都能按的快捷键（`ctx.shortcuts`）这两张登记表还在页面上，内核和内核的测试插件在用，第 2 版插件的 ctx 上没有它们：开成口子还是撤掉还没定（需求 0252「留到以后」）。第 1 版的弹层（`ctx.overlays`）、对话的渲染器和输入区控件（`ctx.chatRenderers`）、文件选择器（`ctx.filePicker`）只有卸载了的插件在用，已经挪出真实代码（需求 0261）：对话壳子、文件选择器按新机制重做时，照设计改走扩展点和服务。

**打开场景**（`opens` 的键、`accepts` 里的项、`ctx.open.request` 的 `kind`）跟组件类型一样写成 `<插件 id>/<名字>`。只在自己插件里发、自己接的场景归插件自己（比如目录树的 `openatelier.files/file`）；几个插件之间都要发、要接的，由 `sdk` 在核心保留的 `openatelier.core/` 下定义，发的和接的都从 `sdk` 拿，谁也不认得谁。现在没有这样的场景：第 1 版的「打开一个对话」随对话插件卸载，在需求 0261 删了，重做对话时再定。

不能拿别的插件的组件类型当场景：拆开或换掉那个插件，发的一方就接不住了。

`opens` 里画布上用的两种跳转（`new`、`bound`）可以带 `title`、`icon`，由打开的一方写成动作，比如目录树的「点开文件」。一个页签会打开好几种东西时，联动设置靠它分开各行，连线的标签也用它。不写时外壳用接收它的组件的名字、卡片类型的名字，不显示场景 id；图标表里认不出的图标名按没写处理。设置里往下一层开的（`next`）不写（需求 0152）。

能接场景的组件，模型的 `reveal` 用 `sdk` 的 `revealCommandOf(这张卡的 params, 说明)` 声明：`target` 就是外壳规范化过的 params，严格收；`hints` 收任何 JSON 值，认哪几项由实现定，认不出的当没给；风险 `read`、`internal`（需求 0124）。

不登记卡片类型、只靠打开请求打开的组件，用 `defaultSize` 说新开的卡想要多大（目录树里看文件的卡就是这样）。画待处理请求的按钮展开 `requestKeyProps('Enter')` 这类键，输入框空着时按键等于点它。

设置里的内容和画布上的卡是同一种组件：同一个 `defineComponent`、同一张登记表。设置一次只露一层（需求 0270）：页自己的内容和插进来的节是这一页的第一层；组件的 `opens` 写 `{ target: 'next' }` 的，模型调 `ctx.open.request` 就在它后面开一层，整块换成接收它的组件，上面几层挂着、藏起来，模型和视图照常跑（需求 0299：回来时滚动位置、没存的输入、点进去的那一行都在），只是视图拿到的 `isFocused` 为假；往 window、document 上挂监听（截键之类）的视图要自己按 `isFocused` 停，不然藏着时照样截。关上设置时才都暂停。`@openatelier/ui` 的设置零件照设置稿的一行设置画（需求 0287）：`SettingsPane` 是一层的内容区（内容在中间排成一栏，`isWide` 宽一些；`copyText` 给了页面的剪贴板才能拷配置项名），`SettingsSection` 是一小节（标题可以不给，不给就不画标题那一行；`onResetAll` 给了出「全部恢复默认」、`note` 底下一句），`SettingsRow` 是一行设置（`change` 给 `isChanged`、`defaultText`、`onReset`：改过左边一道蓝线、出「恢复默认」、右键菜单能恢复默认；`configKey` 是它在配置文件里的名字，右键菜单里能拷贝；`detail` 是在它下面展开的一段；`isSingleLine` 时控件不换到下一行，挤的是名字，需求 0304），`SettingsDrillRow` 是往下一层的一行（右边写现在的值和「›」），控件有 `SettingsSelect`、`SegmentedControl`、`Switch`、`NumberStepper`（「− 值 +」加单位），`KeyCap` 画一个键帽（一个键拆成几格用 sdk 的 `shortcutCapsOf`）。要自己滚到某一块（比如索引点了滚过去）用 `settingsScrollerOf` 找这一层真正在滚的框：页的第一层按内容长高，滚的是外面整层，不是 `SettingsPane`。默认值由页的模型从 `defineConfig` 的声明取，零件不认配置。设置自己的子页在父页第一层的那一行由设置画，说明和现在的值由子页登记时给。

## 往设置里挂页

设置只管全局公共的部分（框架、搜索、设置自己的几页）。别的插件在清单 `contributes.settingsTabs` 里把自己的页挂进设置，内容由它自己登记的组件画（需求 0270）：

```jsonc
"contributes": {
  "components": [{ "type": "acme.notes/settings" }, { "type": "acme.notes/sync-settings" }],
  "settingsTabs": [
    {
      "id": "acme.notes/settings",
      "place": { "kind": "page", "group": "components" },
      "follows": "device",
      "hasSubpagesInNav": true,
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

- **三种位置**（`place`）：`page` 在一组里新开一页（`system`、`components`、`host` 三组）；`subpage` 在一页下面挂子页（树最多三级：组 › 页 › 子页）；`section` 往一页或子页的第一层插一节。同一个位置里按 `order` 排，小的在前；没写的在写了的后面，按 `id` 排。
- **`follows`**：这一页跟谁走，`device` 或 `host`，只有 `page` 能写；不写按组，系统、组件跟设备，主机跟主机。系统组的页不能写 `host`。
- **`hasSubpagesInNav`**：只有 `page` 能写（需求 0301）。写 `true`，这一页的子页也列在设置左栏里，能收起展开；不写左栏只列这一页，子页从这一页第一层那一行点进去，进去时左栏亮这一页、目录条写到子页。设置自己的页都不写（「外观 › 字体」不在左栏）。一页都没有的组，左栏连组名都不画。
- **`content`**：自己登记的组件 id。主机组的页，内容的 `params` 是 `{ hostId }`（本机 host 的 id），别的是 `{}`。
- **按内容长高，`size.height` 不能用**：一页的第一层（页自己的内容、插进来的节、子页那几行）竖着排、各按内容长高，整层一起滚。这时交给视图的 `size.height` 是 0，视图别拿它排版，按内容自己的高排；`size.width` 照常是这一层的宽。往下开的层只有一份内容，照外框画（`size` 是这一层的大小），内容长了它自己滚。组件宿主经 `ContentSituation.fit`（`frame` 照外框画、`content` 按内容长高）把这件事交给视图，视图用 `@openatelier/ui` 的 `useContentFit()` 读；`SettingsPane` 自己认，按内容长高时不撑满、不自己滚。
- **`search`**：能被搜到的项，静态写在清单里。点搜索结果开到这一页，内容的 `reveal` 收到的 `hints` 是 `{ search: <项的 id> }`。
- **点开才叫醒**：设置建左栏、搜索只读清单，不叫醒插件；打开那一页时内核才挂它的内容、按 `component:` 条件叫醒它。所以 `settingsTabs` 单独一栏，不走 `extensions`（插进口子的条目会给插件加 `extension:` 条件，设置一读就全叫醒了）。
- **没起来、停了、断了**：内容还在起、起不来、停了，画组件宿主的占位，设置别的地方照常。主机组的页在本机 host 连不上时画「本机连不上」，不挂内容、不叫醒插件，连上后自己挂回去。插件停用、卸载、以安全模式启动时它的页都不出；正看着的页撤掉了，退回这一组的总览页、说一句。
- **口子**：设置开的扩展点 `openatelier.settings/pages` 只管版本。打包时自动给写了 `settingsTabs` 的插件补上 `requires.extensionPoints` 里的这一项，作者不用写。

谁能挂在哪，打包时核一遍，设置建登记表时再核一遍，被拒的那一条不出：

| 谁                       | 能开页的组       | `subpage.parent`、`section.page` 能是    |
| ------------------------ | ---------------- | ---------------------------------------- |
| 系统插件                 | 系统、组件、主机 | 自己的页；设置开放的页                   |
| 第三方插件（官方、个人） | 组件、主机       | 只能是自己的页，而且是同一份清单里写了的 |

设置开放给系统插件挂的页（只加不改：改名、删页要涨 `openatelier.settings/pages` 的大版本）：

| 页 id                             | 是什么      |
| --------------------------------- | ----------- |
| `openatelier.settings/general`    | 系统 › 通用 |
| `openatelier.settings/appearance` | 系统 › 外观 |

## 每个位置都一样的规矩

- **先 `define…`，再 `register`。** `define…` 在定义时就查写法，错了当场报错；`register` 只管登记。
- **id 写成 `<插件 id>/<名字>`**，同一个 id 登记两次报错。
- **登记跟着插件走。** 插件卸掉，它登记的东西自动撤掉，开着的卡变成「打不开」，装回来又好了；插件不用自己清理。
- **是谁登记的、谁发起的，由框架从 `ctx` 认**，不能自报。比如同样具体的渲染器第三方的排在出厂的前面，就是按登记方的身份排的。
- **模型和视图分开。** 状态和操作都在模型里，视图只负责画；卡片、弹层、设置都是这样。
- **命令的风险按它对应用里的东西（画布上的卡片和页签、文件、配置、对话）有什么影响定。** 不改这些的是 `read`，只动「怎么看」的也算：露出或跳到某一行、展开收起、选中、移动焦点、滚动、搜索和过滤、切页签、切画布、临时放大，这类状态顺手存进了页签内容或画布也一样。改东西但不丢数据的是 `safe`（新开页签、换文件夹、改布局）。另一个窗口在写这张画布时，这个窗口是只读的，画布页签里的模型 `read` 以外的命令一律不执行，只看风险，没有放行名单；弹层和设置里的卡不写画布，建模型时不看只读，只读窗口里照常执行。拿不准时问一句「只读窗口里做了、没存下来，用户会不会以为丢了东西」，会就不是 `read`。每个插件在模型旁边写一张风险表测试守着：用 testkit 的 `commandRisksOf(模型定义)` 读出每条命令的风险，跟表整表比对（`toEqual`），新加的命令没归类就红，不要自己再写一份读风险的帮手（例子见 `packages/workbench/src/settings/system-tabs/models/command-risks.test.ts`）。
- **出错只影响自己。** 一张卡的模型建不起来、视图画不出来，只在那一张里提示。
- **只依赖 `@openatelier/sdk` 和 `@openatelier/ui`**（测试另加 `@openatelier/testkit`），不引用别的插件。要用别的插件的能力，走它提供的服务（`ctx.services.use`）、它开的口子或者打开请求。

## 图标

软件里的图标是一套自己画的「甲」（需求 0272），形状只在 `packages/ui/src/icon-glyphs.ts` 一处，`Icon` 按名字画。插件用到图标的地方（清单的 `icon`、卡片类型、页签、菜单项、`opens` 的跳转）都写这张表里的名字；认不出的名字画默认图标（一个空的圆角方块），不报错。

- **三种画法**：`variant` 不写是简化版（一个颜色、跟着 `color` 走），卡里、页签、列表、菜单、设置都用它；`tile` 是方块版，画在彩色方块上；`full` 是完整版（银色渐变、投影），只给浮在画布上的外壳用，插件不用。
- **插件自己画的图标**（组件里自己写的 SVG）照简化版画：24 × 24 的格子、四周留 1；线宽按屏幕像素算，图标 20 像素以下是 1.5、20 像素及以上 1.75（方块版 20 以下 1.35）；圆头、圆角转角；颜色只用 `currentColor`，不写死颜色、不带渐变和投影。外壳和卡按状态给颜色（平时 `--oa-icon`，次要 `--oa-icon-dim`，悬停、选中 `--oa-icon-hi`）。
- **图标表是插件接口的一部分**：只加不改。改名、删掉一个名字要把页面侧的插件接口级别加一、抬高 `minLevel`（`packages/sdk/src/plugin-api.ts`）；要加新图标，先照同一套分层画、跟别的图标并排看过再加。

## 右键菜单

对着一个东西才有菜单，菜单里只列对它能做的事；没有东西的地方右键什么都不出，浏览器自带的菜单也不出（需求 0075）。

- **页签的菜单由外壳拼，分三段**：卡片的操作（新增页签、重命名页签…、联动设置…、放大）→ 这个页签自己的操作 → 关闭（关闭页签、关闭其他页签、关闭这张卡）。在页签上、标题栏空白处和按钮上点右键都是它（后两处是当前页签的）。中间那段就是组件 `menus` 里此刻该列的项：
  - `group`：同一组的挨着写，跟上一项不同组时中间画一条分隔线；
  - `when(state)`：这会儿列不列，跟这类东西无关的不列（比如没打开文件夹时，目录树只列「打开文件夹…」）；
  - `isEnabled(state)`：这会儿能不能点，跟它有关、只是这会儿做不了的灰着；
  - `shortcut`：同一个组件 `shortcuts` 里一条的 id，菜单右边写它生效的键；
  - `isDanger`：删东西的（移到废纸篓）用红字。
    `when`、`isEnabled` 出错只影响这一项：`when` 出错不列，`isEnabled` 出错灰着。
- **卡片顶部栏只放外壳的按钮。** 组件自己的按钮放在内容的第一行（目录树把搜索、刷新放在根目录那一行），常用操作放进页签菜单的中间那段。
- **内容里的菜单由组件自己出**，对着具体的东西（一行、一条消息），用 `@openatelier/ui` 的 `PopupMenu` 画，`target` 给被右键的那个元素：菜单开着时它描一圈线，选中不变，菜单只作用在它上面。内容里的空白处不出菜单。
- **自己出了菜单就 `preventDefault`。** 外壳在 `document` 上收没人处理的右键、拦下浏览器的菜单；只 `stopPropagation` 不 `preventDefault`，外壳收不到，浏览器的菜单会弹出来。
- **文字框和事先选中的文字由外壳出编辑菜单**（需求 0077）：能输入的地方是撤销、重做｜剪切、拷贝、粘贴｜全选，按右键之前就选中的不能改的字只有拷贝。外壳在捕获阶段先接走，组件不用、也接不到这两种右键。卡片内容区里的字默认能用鼠标选，不想被选的（列表的行、按钮）自己设 `user-select: none`。
- **写菜单项**：动词开头，说清对谁做什么（「停止这一轮回复」「从这棵树移除（不删文件）」），尽量短；同一件事在各处叫同一个名字（都叫「拷贝」，不混用「复制」）；点了还要再输入或再确认的，名字后面带「…」；常用的放上面，改名、删除这类改掉它本身的放最后一组；有快捷键的写上；子菜单最多一层；暂时做不了的用 `hint` 在右边写为什么。

## 加一个新的位置

想让别的插件往一个新地方加东西（比如状态栏、命令面板）时，开一个扩展点，不在外壳里给某个组件开后门：

1. 在开口子的那一方的 `src/shared/` 里用 `defineExtensionPoint(名字, { version, entry })` 写口子：名字是 `<自己的 id>/<短名>`，`entry` 是条目静态部分的 zod 结构（打包时读成 JSON Schema 写进产物清单）；运行时部分的类型写在泛型里。
2. 在清单 `provides.extensionPoints` 里声明：哪一侧（`side`）、一条还是多条（`cardinality`）、`allow`（哪几种插件能插）、`takeover`（同一位置后来的怎么办，见下面「扩展点」）、`risk`、`title`。系统插件开的口子 `allow`、`takeover`、`risk` 必须写。
3. 读的一方 `ctx.extensions.read(名字)` 拿读者，画登记着的条目；要用某一条时 `load(条目 id)`。
4. 在 `tests/fixtures/plugins/` 里放用它的夹具插件，测插得进、被拒的拒得掉。
5. 在上面「能注册到哪些位置」里加一行。

这动的是公开接口，按 [development.md 的协议变更](development.md#协议变更)走。

## 服务

插件之间、插件和内核之间不直接拿对方的对象，一律经壳子里的服务中介（设计第 5 节，需求 0252）。使用方拿到的是**门面**：注册时就建好，提供方起来时把实现挂上、停了摘下，换代时门面不变，使用方不用重建。

**提供**（后台部分能提供；前端部分只有系统插件能提供页面侧的服务，见下面「页面侧的服务」）：

```ts
// src/shared/index.ts：契约两侧共用
export const echoContract = defineService('openatelier.test-echo/echo', {
  version: '1.0',
  allow: ['system', 'official', 'personal'],
  methods: { echo: defineRpc({ input, output, risk: 'read', describe: '…' }) },
  topics: { ticks: defineTopic({ args, snapshot, event, sequence: 'source', describe: '…' }) },
});

// src/host/index.ts
const echo = ctx.services.provide(echoContract, { methods: { echo: … }, topics: { ticks: … } });
echo.setCapability({ available: false, reason: { 'zh-CN': '…', en: '…' } }); // 这台主机这会儿没这项能力
```

- 清单 `provides.services` 里要声明这个服务（名字、版本、`side: host`、标题）；没声明的、版本跟清单不一样的、已经挂着实现的，`provide` 抛错、记诊断 `undeclared-service`。
- `capability` 不写就是「有」，门面报 `online`；报 `available: false` 门面变 `unavailable`（带原因），调用回 `UNAVAILABLE`，插件不算起不来。能力会变就随时 `setCapability`（回声服务按配置「假装没有回声」报）。
- 插件停了实现自动摘掉，门面回 `offline`；不用自己 `withdraw`。
- 由提供方自己编序号的话题（`sequence: 'source'`）：壳子把游标的 epoch 包上这一代，换了代以后带旧游标来订的，提供方收到的是没游标的请求、回整份，开场原因 `epoch-changed`。

**使用**：清单 `requires.services` 写上服务名和要的版本（硬的、可选的都算），然后 `ctx.services.use(名字)`：

| 哪一侧                 | 回什么               | 怎么调                                                                                                                                           |
| ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 前端部分               | `PageServiceFacade`  | `call(方法, { hostId, …入参 })`、`subscribe(话题, { hostId, …参数 }, 监听)`、`status(hostId)`、`onStatus`                                        |
| 后台部分               | `LocalServiceFacade` | 进程内调同一台 host 上的服务：`call`、`subscribe` 不带 `hostId`，`status()`、`onStatus`                                                          |
| 前端部分用页面侧的服务 | `PageFacade<接口>`   | 内核的 `ctx.services.use(契约)`；系统插件提供的 `ctx.services.use<接口>(名字)`：门面就是接口，同步调，不带 `hostId`；另有 `status()`、`onStatus` |

- 在同一个 fiber 里对同一个名字拿到的是同一个对象，换代时也不变；`subscribe`、`onStatus` 记在调 `use` 的那个 fiber 上，它停了（一般是插件停了）自动退订。视图、模型拿插件交来的门面去订时，订阅也记在插件的 fiber 上：用完自己调回的那个函数退订（视图在 `useEffect` 的清理里，模型交给 `ctx.effect`），不然卡关了订阅还挂到插件停。
- **状态**：`starting`（提供方正在起）、`online`、`updating`（提供方在换代：订阅照「不可用」关掉，新一代挂上回 `online`，带旧游标重订）、`unavailable`（这台主机没这项能力，带原因）、`offline`（提供方没在跑、连接不在线）、`missing`（那台 host 没有这个服务，可选的服务没人提供也是它）、`incompatible`（版本不够 `requires` 要的，带两边的版本）。
- **谁能调**：门面每次调都按调用方插件的种类（按签名算）核方法上的 `allow`，没有就核服务的 `allow`；不在里面的不发、回 `PERMISSION_DENIED`。契约里标了 `requiresGesture` 的方法，前端部分只能在用户亲手的一次点击、按键里调，不然也回 `PERMISSION_DENIED`。这些防的是诚实的插件没声明就用，不是安全边界。
- **页面侧的服务**（需求 0264、0273、0283）：跟使用方在同一页、同一线程，渲染里要同步读，参数里带回调和元素，所以契约只有规则（名字、版本、`allow`、每个方法的风险）加接口类型，不写 zod、不回 Promise，入参由提供方自己核。规则登记在 protocol 的 `KERNEL_CONTRACTS`（`side: 'page'`）。接口类型配在哪按一条规矩分（需求 0283）：接口里不带 DOM、React 类型的放 `@openatelier/sdk`（不带 DOM 的模型也能用），带的放 `@openatelier/ui`；读它的 React 钩子一律在 ui。现在 sdk 里有 `pluginMarketContract`（本机 host 的插件表和市场操作，连同它的 `PluginMarketView`）、`appearanceContract`（主题表和现在的外观）、`safeModeContract`（开内核画的安全模式页，只有 `open(reason)`：原因只收 `settings-missing`，设置入口此刻在线时不理；安全模式页和设置的「主机 › 概览」拷的诊断信息是同一份 sdk 的 `diagnosticsOf(list, context)`，需求 0288）、`clientConfigContract`（`openatelier.shell/client-config`，需求 0284：系统插件在页面上读写配置，接口就是页面的 `ConfigStore`，设备范围的直接调、主机范围的经 `forHost(hostId)`，现在只跟着本机 host；按调用的那个插件核分类权限，跟 `ctx.config` 一样），还有 `avoidContract`、`notificationsContract`、`settingsEntryContract`（`open(去哪)`：去处有 `{ to: 'plugins' }`、`{ to: 'plugin', pluginId }`，需求 0288 加了 `{ to: 'about' }` 开到「系统 › 关于」）、`storageContract`、`windowContract`（需求 0269），`hostsContract`（`openatelier.shell/hosts`，需求 0270：本机是哪台、按 `hostId` 取连接状态，变了通知；`hostIds()` 列登记过、连上过的主机，按登记的先后（需求 0303，设置左栏的主机下拉列它们）；接口按 `hostId` 写，留着连几台的口子。需求 0288 加了 `overview(hostId)`：握手时报的版本、是不是安全模式、数据目录、插件接口级别，0300 加了机器名 `name`（只给界面显示，不写日志、不进诊断信息），没连上过是 `undefined`；`canRevealDataDirectory(hostId)`、`revealDataDirectory(hostId)`：在访达中显示这台主机的数据目录，只对本机、而且在 Mac 客户端里，显示哪个由主进程按它起 host 时的数据目录定，页面不传路径，别的回 `UNAVAILABLE`），`clientAppUpdateContract`（`openatelier.shell/client-app-update`，需求 0291：软件更新的状态和该不该提醒、订阅，检查、下载转给本机 host，装、退回、在访达中显示、打开下载页经 Mac 客户端的桌面桥，浏览器页面里 `canInstall()` 为假、那几样回 `UNAVAILABLE`；装、退回在契约上标了 `requiresGesture`，门面照契约核，不在亲手点的那一下里回 `PERMISSION_DENIED`；跟浮岛的更新面板是内核里同一份入口；软件更新的文案 `updateMessages` 和规则（有哪几行、给哪几个按钮的 `updateRowsOf`，`isCheckAllowed`、`confirmationLines` 等）只在 ui 一份，Mac 主进程经不带 React 的子路径 `@openatelier/ui/update-text` 引，依赖门禁守着它不拉进 React；确认那一步要换到的那一版还在不在（`isStillOffered`）不带文案、模型也要，放在 sdk；插件只按共享模块的名字 import，`@openatelier/ui/update-text` 这种深路径插件里用不了，需求 0288），避让区用到的窗口几何（`WindowEdge`、`PixelRect`、`Insets`）也在 sdk；ui 里带 DOM、React 类型的有 `overlaysContract`、`componentsContract`、`shortcutsContract`。组件宿主 `components` 的模型由内核按 id 建、管一生，挂内容的一方只管位置；模型不依赖 React，视口外的卡也有模型，所以画内容另开 `render(tabId, situation)`，不在挂的时候回元素；挂内容用 `mount(input)`，回句柄 `{ setActive, release }`，挂的一方停了要自己撤，`whenReady(tabId)` 等模型建好（需求 0285）。门面只收挂内容的那几样，主机、存储不经门面开。门面每次调用先核 `allow`、方法标了 `requiresGesture` 时是不是在你亲手点的那一下里（需求 0291，不在回 `PERMISSION_DENIED`）和提供方在不在，不在回 `UNAVAILABLE`（同步抛）；实现要知道是谁在调的（按调用方核权限、按调用方的角色给数据），内核挂按调用方建的实现，门面每次把调用方（插件 id 和种类）交给它（需求 0284）。所以要经设置入口做的事（开关设置、去装插件、安装、看详情）一律走 sdk 的 `withSettingsOrSafeMode`（开关设置是 `toggleSettingsOrSafeMode`）：入口在就做，不在就经 `safeModeContract` 开安全模式页，设置起不来时插件的事只能在那里处理；「先回到画布」的操作关设置用 `closeSettingsIfOpen`（需求 0283）。`KERNEL_CONTRACTS` 每条写明 `side: 'host' | 'page'`，标了 `role` 的是角色契约（`settings-entry` 的 `role` 是 `settings`），由担这个角色的系统插件提供；`settings-entry` 的 `reportAnchor(box)` 是浮岛把齿轮的框报给设置、面板从它长出来，过渡用，0294 齿轮归设置以后删（需求 0285）；页面侧和主机侧不许同名。现在这几个只给系统插件用。
- **系统插件在页面侧提供服务**（需求 0265）：`ctx.services.provide(契约, 实现)`，只给系统插件，别的抛「没有这项权限」。能提供的只有两种：自己清单 `provides.services` 里 `side: page` 的（打包时也只许系统插件这么写；同一个名字页面侧、host 侧不许各有一份）、自己担的角色的角色契约。内核别的服务不能顶。使用方拿不到提供方包里的契约值，按名字用、只 `import type` 接口，规则从提供方的产物清单读。插件停了实现自动摘掉。
- 页面这一侧入参不校验（host 上的提供方按契约核），出参原样交回。

示例计数卡（`tests/fixtures/plugins/demo-backend`）的后台部分经状态服务存数、`provide` 计数服务；它的模型还经画布 ctx 的 `ctx.hosts.proxy(契约)` 调，按 `params.hostId` 和连接状态算按钮可不可用（需求 0242 的两半对接夹具）。每台 host 上登记着的插件由连接层维护：`ctx.hosts.get(hostId).plugins` 是那台 host 的注册表，握手给初值，之后跟着 `openatelier.shell/plugins` 的 `registry` 话题变；`null` 是还没报告，`[]` 是确实没有。

## 界面系统插件（需求 0265）

画布、侧边栏、设置以后是页面侧的系统插件，各担一个**角色**：清单写 `uiRole: canvas | sidebar | settings`（只有 `kind: system` 的能写）。内核、host 的代码里只认角色名，哪个插件担哪个角色是清单里的数据。

- **版本组**：本机 host 在 `welcome.uiGroup` 里按窗口发这一组插件（各自的角色、这次用的是现在用的还是上一个）、这个软件要哪些角色（`requiredRoles`：从安装包带的种子包的产物清单读 `uiRole`，跟装没装、起没起来无关；没带种子是空的，需求 0279）和这个窗口还能整页重载几次（一次启动最多 2 次）。安全模式页拿它减去担着的角色，就是缺的。一个起不来（import 求值抛错、`apply` 抛错、10 秒没好），host 照状态机把**它一个**往下退一步（先上一个，再软件自带的），页面提示一声、整页重载；没有可退的、重载用完了，画布交给安全模式页，别的这次只缺它。
- **窗口层** `ctx.layers.mount(层, render)`：只给系统插件。三层：`canvas`（画布层）、`sidebar`（侧边栏层）、`panel`（整窗面板层），每层只收一个。`render` 交回 React 元素，由内核挂在自己的树上（不 `createRoot`），跟着内核的语言、外观、快捷键作用域走；每层套内核的错误边界，画不出来只换掉这一层。面板层有人时画布层整块 `inert`，撤掉以后焦点还给挂面板之前的元素。根自己照 `--oa-z-*` 定层级，插件停了跟着撤。
- **第一帧** `ctx.layers.reportFirstFrame()`：担画布的那个画出第一帧时报。内核只认组里画布那一代的第一次；Mac 客户端在窗口看得见的 15 秒里没收到就判这一版可疑。界面系统插件转正看这里（画布看第一帧，别的看起好），不看后台的 90 秒。
- **安装包带的插件包**（需求 0268）：打包的应用在 `Contents/Resources/app/plugins/` 带 `seeds.json`（清单钥匙签的 `seeds.sig`）和带 `uiRole` 的系统插件的包，主进程经 `OPENATELIER_SEEDS_DIRECTORY` 交给 host（没有清单公钥的包不装）。host 启动时照它装没装过的、换上软件带来的更新版、换掉跟这个软件不兼容的（业务机制第 6.4 节），`installed.json` 每个插件记下见过的自带那一版，种子变了才比；安装包带着的总清单里没有也不移除。系统插件打不开时退「现在用的 → 上一个 → 自带的」（版本组 `step` 2），`openatelier.shell/plugins` 的 `restoreBundled` 从它装回，不下载。

## 扩展点

口子由一方开、别人往里插（设计第 6 节）。条目分两部分：**静态部分**写在贡献方清单的 `contributes.extensions` 里，注册时就进登记表，不跑代码就能列出来；**运行时部分**（函数、组件）贡献方起来以后在 `apply` 里交：

```ts
// 贡献方：清单里 "contributes": { "extensions": { "openatelier.test-echo/greeters": [{ "id": "whisper", "title": … }] } }
ctx.extensions.contribute<GreetersPoint>('openatelier.test-echo/greeters', {
  id: 'whisper',
  title: { 'zh-CN': '悄悄说', en: 'Whisper' },
  greet: (text) => text,
});

// 读的一方
const greeters = ctx.extensions.read<GreetersPoint>('openatelier.test-echo/greeters');
greeters.items(); // 现在登记着的：静态部分、归谁、isLoaded
const chosen = await greeters.load('whisper'); // 只叫醒这一条的贡献方，回静态部分加运行时部分；没有这一条回 undefined
```

- `read`、`contribute` 的口子要写进清单 `requires.extensionPoints`（自己开的口子不用）。`contribute` 只收清单里静态声明了的那一条（同口子、同 `id`）。
- `subscribe` 有增减就通知；`activate()` 叫醒全部贡献方，少用。贡献方停了运行时部分自动撤，静态部分留着。
- 两侧各一份登记表：口子开在哪一侧（`side`），就在哪一侧读、插。
- **注册时每次都核**（sdk 的 `plugin-rules`，装的时候也用同一套）：贡献方 `requires.extensionPoints` 写了这个口子、版本够；种类在口子的 `allow` 里；静态部分对得上口子的 `entry`；`takeover` 是 `declared` 的口子里，同一位置有系统、官方插件的条目时，要写 `"takes": "<它的 id>"` 才能顶替，没写的拒；`never` 的口子里已经有人的，后来的拒；`open` 的口子不限。被拒的只是那一条不登记（记诊断 `extension-rejected`，写清口子、原因、撞了谁），插件其余部分照常登记。
- 同一位置有几条时，按种类系统 → 官方 → 个人排，挑排在后面的（写了 `takes` 的个人插件顶替内置的那条）。

## 系统剪贴板

模型命令通过画布 ctx 的 `ctx.clipboard.writeText(text)` 写当前客户端设备的系统剪贴板；浏览器页面和 Mac 客户端共用接口，只写文字、不读取，服务风险为 `safe`。视图只派发模型命令，不直接访问 `navigator.clipboard`。

完整例子见 `tests/fixtures/plugins/demo-backend/src/client/models/counter.ts` 的 `copyCount`：命令声明 `risk: 'read'`、`runsInGesture: true`，实现先调用剪贴板，再捕获 `RemoteError` 保存失败状态，由视图按字典提示；普通编程错误继续抛出。不要在视图用 `void model.dispatch(...)` 时遗漏平台失败的处理。

写系统剪贴板不改应用里的东西，所以拷贝命令按上面「命令的风险」用 `read`，只读窗口里也能拷贝；按钮仅在没有可拷内容时禁用。`PLUGIN_SERVICES.clipboard` 仍标 `safe`：服务风险描述插件可以覆盖系统剪贴板的能力，与命令对应用数据的影响分开。

拷贝命令在声明里写 `runsInGesture: true`（需求 0165），在命令的第一次 `await` 之前发起写入，前面不要先等网络或弹层。同一个模型的命令平常按顺序一条一条跑，标了这一项的不进队列：视图在点击、按键的处理里调它，模型实例当场执行到第一个 `await`，不排在前面没跑完的命令后面（点击带来的用户激活只管几秒，前面排着一条几秒的命令，激活就过期了，写不进去）；它读到的是此刻的状态，前面排着的命令（比如右键没选中的行时先排的「选中它」）还没改出来，所以要对着哪一项由视图在入参里交；实现发起写入以后只记失败提示，不再等后台、改别的状态。只有要用户这一次操作才做得成的命令才标，别的命令照常排队。平台适配不预先查询权限、不加异步等待、不重试。平台 `has('clipboard')` 只说明 API 存在，不能保证有焦点、权限或用户激活。

失败统一拒绝为 `RemoteError`：`UNAVAILABLE` 是没有 API，`PERMISSION_DENIED` 是浏览器拒绝（权限、焦点或激活），`INTERNAL` 是其他平台错误，保留原错误消息及 cause。模型捕获后用 `sdk` 的 `clipboardFailureOf(error)` 认出是哪一种（别的码一律算 `INTERNAL`），转换成自己的失败状态和字典文案，用户可以重新点击。`runsInGesture` 只管「当场执行」，不是权限：只接受本人亲手操作的命令（技术方案第 9.4 节的 `userGestureOnly`）还没做，不把浏览器激活机制当作框架权限。

单测用 `createRecordingClipboard()`，把返回的 `clipboard` 传给 `createTestModel` 的服务选项；`writes` 记录每次尝试的原文（含失败），`failNext(code: ClipboardErrorCode)` 支持 `UNAVAILABLE`、`PERMISSION_DENIED`、`INTERNAL`，只让下一次失败。完整例子见 `tests/fixtures/plugins/demo-backend` 的 `copyCount` 命令。

## 插件自己的配置

用户要查看、手改和同步的设置放进配置。一个插件一类，在 `src/shared/index.ts` 导出 `config`，分类名必须等于插件 id，`scope` 写明这类配置归谁：`device` 是这个客户端的（存在提供页面的那台主机上），`host` 是那台主机的：

```ts
import { defineConfig, z } from '@openatelier/sdk';

export const config = defineConfig({
  category: 'carol.regex',
  scope: 'device',
  version: 1,
  schema: z.object({ isLive: z.boolean().default(false) }),
});
```

模型从 shared 导入声明，调用 `ctx.config.get(config)`、`ctx.config.update(config, changes)`、`ctx.config.watch(config, listener)`；`host` 范围的分类在页面上经 `ctx.config.forHost(hostId)` 写明哪台再调这几个方法，混用在类型上编不过、运行时也抛。配置值或者问题变化都会通知；观察返回取消函数，模型用 `ctx.effect` 管它。后台部分用自己 ctx 上的 `ctx.config`（这台 host 的配置，主机范围、窗口范围的都收）。设置行用 `SettingsRow.configKey` 写出文件中的项名，右键那一行「拷贝配置项名」（需求 0287；0304 删了悬停出的「{ }」）。真实加载与持久化的验证见 `tests/fixtures/plugins/config-toggle`。

host 在插件启用、清单兼容且允许运行时加载 shared，登记配置后再起后台半；只有前端半的插件也能用。文件是 `config/plugins/<插件 id>.json`，首次写入带 `version` 和指向 `schemas/<插件 id>.schema.json` 的 `$schema`。手改文件会同步到页面，写错的项用默认值并报告问题。

插件停用时撤掉登记、保留文件；重新启用读回。后台半失败或重新加载不撤配置。声明不是 `defineConfig` 的结果、分类名不等于自己的 id，记配置诊断并跳过这一类。`shared` 本身加载失败（import 抛错，`defineConfig`、`defineState` 在定义时就抛错都算）记 `load-failed`（`field: shared`），配置和状态都登记不上，插件仍照常加载。重新加载只重来登记失败的那一样，登记好了的不撤。

权限由发起调用的一端按真实插件身份检查，组件模型也认到登记它的插件名下：所有插件能读核心分类（`general`、`keybindings`、`models`、`appearance`、`plugins`），只有系统插件能写；插件分类仅其自己能读写，越界抛 `PERMISSION_DENIED`。核心调用不限制。这是受信任插件之间防误用的约定，不是恶意代码隔离。

插件自己记的、只在这台机器上有意义的东西（最近打开、上次的位置）不放进配置，放进下一节的状态。

## 插件自己的状态

软件自己经常写、只在这台机器上有意义、用户不用看也不用改的东西放进状态。三样东西各管各的：

| 放哪               | 放什么                                     | 存在哪                                                        |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------- |
| 配置 `ctx.config`  | 用户要查看、手改、同步的设置               | host 的 `config/`，能手改                                     |
| 状态 `ctx.state`   | 插件自己记的、只在这台机器上有意义的       | host 的 `state/<插件 id>/<状态名>.json`，重开还在，两侧都能用 |
| 模型的 `persisted` | 页签自己的内容（这一页签的输入、滚动位置） | 客户端本地，跟 host 不走                                      |

在 `src/shared/index.ts` 用 `defineState` 声明，导出名固定是 `states`（一个数组）。归哪个插件由框架从调用方认，声明里不写插件 id：

```ts
import { defineState, z } from '@openatelier/sdk';

export const recentFolders = defineState({
  name: 'recent-folders', // 插件里唯一，也是 host 上的文件名：最多 200 个字符
  version: 1, // 值的规则变了就加一
  schema: z.array(z.string()).default([]), // 顶层要写默认值
});

export const states = [recentFolders];
```

模型 import 这份声明当键，用画布 ctx 的 `ctx.state`：

```ts
const folders = ctx.state.get(recentFolders); // 同步；没存过、读不懂时是默认值
const stop = ctx.state.watch(recentFolders, () => {
  // 值变了，再 get
});
await ctx.state.update(recentFolders, (current) => [...current, folder].slice(-5));
```

- `get` 在值没变时每次给同一个冻结的对象，要改只能 `update`；视图拿它当快照是稳的。
- `update` 整份换：`updater` 拿到现在的值、交回新的值。交回的值先过一遍 JSON 再按声明校验，不合回 `INVALID_INPUT`，一次最多 1 MiB。客户端发现别的窗口刚改过，会取最新的重跑 `updater`，最多 3 次，还冲突回 `CONFLICT`——`updater` 不能有副作用。没连上本机 host 回 `UNAVAILABLE`。
- 每次 `update` 都真写盘、同步到盘才算完（一次约多 5 ms，需求 0280），同一条状态的几次改动排着队一次一次写。别按帧、按键写：拖动、打字这类连续变化攒到停下来（松手、失焦、停顿一会儿）再写一次。
- `watch` 返回取消的函数；调用方的上下文销毁时（插件卸掉、模型销毁）自动取消。
- 状态在第一次 `get`、`watch` 时才向本机 host 订。要在某个时刻同步读到 host 上的值（比如打开选择器时就定从哪个目录开始），在 `apply` 里 `watch` 它，插件装上就订着，host 一连上值就到。
- 存下来的版本跟声明不一样（插件升级了）当读不懂：用默认值、记一条日志，不做迁移。
- host 在插件该跑的时候读 `shared`、登记 `states`，然后才起后台半；只有前端半的插件也登记。停用就撤，文件留着。`states` 不是数组、里面有不是 `defineState` 造的、名字重复，记诊断 `invalid-manifest`（`field: states`），整份不登记，插件照装。
- 认不出调用方是哪个插件的（外壳、核心代码）回 `PERMISSION_DENIED`：状态只有插件能用。

后台部分用状态服务：`ctx.services.use('openatelier.shell/state')`（清单 `requires.services` 写上），按 `{ plugin, name }` 调 `get`、`update`，订 `changes`。完整例子见 `tests/fixtures/plugins/demo-backend` 的后台部分。

**本机偏好** `ctx.prefs`（前端部分，需求 0281）：要在画第一帧之前就读到的小东西（停在哪、开没开）放这里，插件不许碰 `localStorage`。`ctx.prefs.initial` 是插件这一次起来那一刻记着的那一份（同步读；读不出来、不是合法 JSON 的当没有，认不认得由插件自己核），`ctx.prefs.set(键, 值)` 写回。按插件分开存，插件之间看不到；写不进去只是下次打开记不住，不抛。

**给测试用的接口** `ctx.testing`（前端部分，需求 0284）：插件里的状态要让端到端和自己的单测读、要让它们调命令时，在 `apply` 里 `ctx.testing?.expose(接口)`。只在开发模式、测试构建和单测夹具里有，正式构建里是 `undefined`，所以一律带 `?.`。约定见 [testing.md](testing.md#浏览器上的线上验收)。

单测用 `@openatelier/testkit` 的 `createMemoryState()`，交给 `createTestModel` 的服务选项 `state`：读、校验、冻结跟真的走同一套，值变了才通知 `watch` 的；`write(声明, 值)` 当别的窗口改了，`failNextUpdate(error)` 让下一次 `update` 失败（比如离线的 `UNAVAILABLE`）。

## 插件怎么装上

插件不编进软件（需求 0242）：后台部分由 host 从插件仓的版本目录 import，前端部分由页面从提供它的本机 host 同源取。两边认的都是产物清单。

### host

host 起来时先整理插件仓（清孤儿、移除总清单里撤下的系统插件、清 `staging/`，需求 0244；`installed.json` 内容读不出、格式对不上时，它和装过的版本都进废纸篓，从空的重来、照常装种子，需求 0278），再读插件仓里装着、启用的当前版本，加载前核文件、身份和接口级别。核不过的这次不登记：插件服务在这次运行里记下（不写 `installed.json`，每次加载前都再核，盘上的文件是唯一的真相），插件列表里它是「文件被改过」（接口级别对不上的是「不兼容」）、带原因，出一条提示，出路是「重新装一次」（`reinstall`，总清单里正好是这一版时）、「从本地导入…」或「更新」；系统插件留着上一个的换回上一个（需求 0260）。换上、启用、重新加载、退回时核不过的也一样记。后台部分按 `<版本目录>/host.js?gen=<代数>` import：Node 按地址缓存模块，同一个版本换一个代数就重新求值。版本目录里的代码 import 的共享模块（zod、cordis、sdk、protocol、config）经 Node 的模块钩子拿到 host 自己那一份。每个插件一个隔离的上下文，`ctx.self` 给它自己的 id、版本和 host 上的私有目录 `dataDir`；`apply` 抛错只坏它自己。装、更新、回到上一个版本、卸载、停用、启用都经内核服务 `openatelier.shell/plugins`：先出确认卡、你亲手点确认，再排队换上（需求 0254）；停用只认插件仓 `installed.json` 里的 `isEnabled`（系统插件停不了、不能卸载），卸载时这个插件的密钥一律进废纸篓，「同时把它的设置和数据移到废纸篓」只管配置和状态。以安全模式起的 host（`OPENATELIER_SAFE_MODE=1`：Mac 客户端带 `--safe-mode` 启动、按住 ⇧ 打开、菜单「以安全模式重新启动」）只起系统插件，官方、个人插件都不起，插件列表里本来能跑的写「安全模式下没启动」（`safe-mode`），坏了的照实写（需求 0267）；页面先出内核画的安全模式页，那里能停用、回到上一个版本、从安装包重新装、更新软件。登记着的插件经 `welcome.plugins` 和 `registry` 话题报给客户端；页面经 `reportPageStart` 报前端部分起没起来，host 据此记转正或起不来（需求 0250）。

**仓库插件**（只在开发版里有）：开发入口 `apps/host/src/main.ts` 把仓库 `plugins/` 下第 2 版的插件构建到数据目录的 `plugins/repo-builds/<id>/<代数>/`（跟打包同一条构建，不签名），登记成来源 `repo` 的插件；改了源码就重新构建、换一个代数，页面跟着重新取。打包入口不 import 这段，正式包、测试包里没有这条路（打包检查核）。

服务、口子归谁：插件只能 `provide` 自己清单 `provides.services` 里声明了的服务（名字在自己名下）；注册时按产物清单给每个服务建门面槽、登记口子和条目，见上面「服务」「扩展点」。

### 页面

页面的加载器 `PageLoader` 跟着本机 host 的注册表：系统插件的前端部分页面一起来就起（`startup`，需求 0265），别的等条件；有前端部分的插件按 `<页面的源>/plugins/<id>/<版本>/~<代数>/page.js` import（地址由 `pluginFilesBase`、`pluginFileUrl` 拼，id、版本各自编码），起一个名字就是插件 id 的 fiber，挂上 `ctx.self` 和身份；换了版本或代数的停掉旧的、起新的；界面系统插件（版本组里担角色的）不在页里热换，旧的照跑，在设置里确认换的那个窗口整页重载一次，别的窗口出提示带「重新载入界面」（需求 0269）。包里有样式（清单 `parts` 有 `style`）的，import 之前先载同一版的 `page.css`、等它载完，样式记在插件的 fiber 上，停了、换代跟着撤；载不进跟 import 不上一样算起不来（需求 0269）。import 不上、`apply` 抛错只有它不起，结果经 `reportPageStart` 报给 host；取之前先 `HEAD` 探一下取不取得到。页面的 `/plugins/` 由三处转给本机 host：Mac 客户端的主进程、开发时的 Vite 开发服务器、端到端测试里 testkit 的 `routePluginFiles`。

测试构建另把 `tests/fixtures/plugins/test-build.json` 列的夹具编进页面，走同一个启动函数，只是模块按包名 import。

### 测试里

- 页面这边：`@openatelier/testkit` 的 `installTestPlugins` 让假本机 host 的注册表里多一条，加载器照常按地址取（测试的 import 查表）、起名、挂身份。
- host 这边：testkit 的 `placePluginFixture`、`startHostWithPlugins` 把夹具用 `packPluginFixture` 现打成包、直接放进插件仓（不签名的记成本地导入）；要签名的系统、官方插件写 `isSigned`，用 testkit `test-signing.ts` 里这个测试进程唯一的那把测试钥匙签、记成市场来的，host 经 `testTrustEnvironmentOf` 认它。要经 host 真的装、更新，用 testkit 的 `startPluginMarket` 起假插件市场，host 起的时候带上它（`startHostWithPlugins` 的 `market`）。只测协议、不测插件的测试入口用 `@openatelier/host-core/test-services` 的 `testOnlyServices` 把服务直接挂在 host 上。

## 第 2 版：插件包和打包命令

插件机制第二版不再把插件编进软件：一个插件的一个版本打成一个签了名的 `.oaplugin` 包（zip），发到 GitHub Release，主机下载、核过以后装进插件仓（[specs/0241](specs/0241-skeleton-package.md)）。这一节写的是打包这一半。

**插件目录**：源清单 `plugin.json` 写 `"formatVersion": 2`，字段见 `packages/protocol/src/plugin-manifest.ts` 的 `sourceManifestSchema`；`package.json` 的 `exports` 定入口——`.` 是前端部分，`./host` 是后台部分，`./shared` 是 `shared.js`（只许声明：契约、配置分类、状态），有哪个入口就有哪一部分。

**写插件的规矩**（打包时在 Node 里用替身 ctx 把两侧的 `apply` 各跑一遍，记下登记的东西写进产物清单，壳子不跑插件代码就能登记它；这几条守不住，记录就失败、打包失败）：

1. 登记在 `apply` 里**同步、无条件**地做：`ctx.components.register`、`ctx.cardTypes.register`、`ctx.services.provide`、`ctx.services.use`、`ctx.extensions.contribute` 都不能放在 `await` 之后，也不能「配置开着才登记」；`apply` 不能是 `async`。
2. 模块顶层不碰 DOM、不碰 `window`：记录在 Node 里跑。
3. 记录有时限，5 秒。
4. 开口子的插件要从某个入口（一般是 `shared`）导出 `defineExtensionPoint` 的结果：口子条目的结构（`entry`）打包时从它读成 JSON Schema。

打包时只认设计定的那几样 ctx 成员（上面第 1 条的，加上 `ctx.self`、`ctx.app`、`ctx.extensions.read`），别的成员在 `apply` 里一碰就报「打包时没有 ctx.X」：它们等插件触发以后才有。源清单里也可以直接写组件、卡片种类、往口子里插的条目，跟代码里登记的合起来，同一样东西两边写得不一样就打包失败；提供的服务要在源清单 `provides.services` 里声明（标题只在那里），版本、哪一侧跟契约对得上；`use` 的服务要写进 `requires.services`。系统插件开的口子要写 `allow`、`takeover`、`risk`，提供的服务的契约要写 `allow`；有后台部分要写 `capabilities`。

**打包**：`pnpm package:plugin <目录名或 id> [--previous <指纹>] [--out <目录>]`。用 Vite 的库模式构建，共享模块（`SHARED_MODULES`、`APP_SHARED_MODULES`）不打进包、只能按名字 import（深路径打包失败，`pnpm check:deps` 也照同一份规矩 `scripts/plugins/shared-modules.ts` 在快检里拦，需求 0288）；入口只能引插件目录里会进包的文件（`src/`、`i18n/`、`assets/` 下，测试和 `testing/` 这类测试帮手除外，规则在 `scripts/plugins/plugin-units.ts`）和 `node_modules` 里的第三方依赖，引了别的（测试帮手、`src/` 以外的代码、工作区里别的包）打包失败；去掉注释、不出 sourcemap，所以只改注释、只改测试时指纹不变。指纹跟 `--previous`（总清单里上一次发布的）一样就打一行 `{ id, fingerprint, publish: false }`、不出包；不一样才按插件自己的发布单元（大版本标签 `major/<插件 id>@`，路径规则见 `scripts/plugins/plugin-units.ts`）算版本号，打出 `out/plugins/<id>-<版本>.oaplugin` 和旁边的产物清单，再自己拆、自己核一遍。打出来的包没有签名。

**签名**：`pnpm sign:plugin <包>`，只在 GitHub 的 `publish` 环境里能用（私钥 `OA_INDEX_SIGNING_KEY`，跟总清单同一把钥匙、同一种签名文件 `plugin.sig`），签好的包原地换掉原来的。签名单独一步、不跟打包放在一起：打包要跑插件代码（构建、记录登记），跟私钥在同一个进程里就挡不住插件拿到它；签名这一步只碰包的字节，不跑插件代码，私钥读出来就从环境变量里删掉。流水线也分成构建、签名两个作业。

**总清单的条目**：`pnpm plugin:entry (<包> | --manifest <产物清单> --file <附件信息>) --index <当前总清单>`，`requires.plugins` 由要的服务、口子推出来，`minApp` 由发布流水线另算；界面系统插件带上产物清单的 `uiRole`，写成 `role`（需求 0279），插件列表的 `role` 没装时取它。

**装的时候怎么核**：`@openatelier/host-core/plugin-package` 的 `unpackPluginPackage` 先拆（拒越界路径、符号链接、重名、坏 zip、超过 1 GiB 或 5 万个文件），`verifyPluginPackage` 再过五关：包的 sha256、签名、每个文件不许多不许少、跟总清单条目一致和身份（`openatelier.` 开头要有我们的签名，系统插件还要总清单里写着是系统插件）、插件接口级别。
