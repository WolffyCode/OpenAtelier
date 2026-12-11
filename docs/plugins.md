# 插件规范

所有功能组件都是插件，自带的和第三方的用同一套写法：agent对话树、agent对话框、文件选择器都是这样登记进来的，以后的目录树、编辑器、终端、Git 也一样。外壳只提供能注册的位置，不认识任何具体的组件。唯一的例外是设置的系统页签（现在是「通用」「外观」「快捷键」「插件」）：一个插件都没有时设置也要打得开，所以暂时放在壳子里，由入口在装插件之前登记（[specs/0235](specs/0235-settings-into-shell.md)）；写法跟插件一样，也是组件加设置页签。设置改造成系统插件时撤掉这条例外；要往这一组加页签，先改这一条和仓库硬规则第 10 条。

目录怎么分见 [architecture.md](architecture.md#插件的结构)，这里讲一个插件怎么写、能注册到哪些位置、以后怎么加新的位置。

## 一个插件长什么样

一个插件 = 一个目录 + 一张清单 `plugin.json` + 前端半（`src/client/index.ts`）、后台半（`src/host/index.ts`），两半都可以没有。插件是谁、什么版本、贡献了哪些组件只写在清单里（下一节）；代码只导出两样：

```ts
/** 要用 ctx 上的哪些服务；它们都就绪了才调 apply。必须是字面量数组。 */
export const inject = ['components', 'cardTypes', 'settingsTabs', 'app'];

/** 只收 ctx 一个参数，不收入口传的选项。 */
export function apply(ctx: Context): void {
  // 画布上的卡：组件的模型类型 id 要先写进清单的 contributes.components
  ctx.components.register(regexCard);
  ctx.cardTypes.register(regexCardType);
  // 它自己的设置
  ctx.components.register(regexSettings);
  ctx.settingsTabs.register(regexSettingsTab);
}
```

- **不导出 `name`。** 加载器按清单给插件的 fiber 起名，id 只有清单一个出处。
- **要的应用级信息走服务。** `ctx.app` 是软件的完整版本号、通道、插件接口级别、键盘按哪个系统认；`ctx.self` 是插件自己的 id 和完整版本号。都要写进 `inject`。
- **`inject` 只写必需的服务。** 名字要在 `sdk` 的 `PLUGIN_SERVICES` 里；本机还没有的，插件一直等着（状态「等待服务」）。可有可无的服务不写进 `inject`，运行时 `ctx.get('名字')` 看有没有。

后台半也是一个插件，`inject: ['remote']`，在 `apply` 里提供服务。

## 插件目录规范

```text
plugins/<名字>/                  名字是插件 id 中点后面的部分
├── plugin.json                  清单是 id、版本的唯一出处
├── package.json                 @openatelier/plugin-<名字>，不写 version
├── README.md                    职责和需求文档入口
├── src/
│   ├── client/index.ts          前端半，只导出 inject、apply
│   │   ├── models/              纯模型，单测写在源码旁
│   │   └── views/               视图和 CSS Modules
│   ├── host/index.ts            后台半，只导出 inject、apply
│   └── shared/index.ts          两半共用的契约和声明
├── i18n/                        defineMessages，中英文键相同
├── assets/                      有静态资源才建，通过 import 引用
└── e2e/                         插件自己的端到端测试
```

只建用得到的半边；建了 client、host、shared 目录就要有对应的 `index.ts`。示例第三方插件放在 `tests/fixtures/plugins/<名字>/`，规则相同。原样打包分发的第三方素材（图标、字体这类，不管是拷进仓库的还是从 npm 包里取的）把许可写在插件目录的 `THIRD_PARTY_NOTICES.md`；npm 库的代码许可由应用构建时统一收集（还没做，需求 0124 记下）。

- **插件状态在 `apply` 内创建，跟着 fiber 走**，不放模块顶层；需长期保留的状态用配置或状态服务。
- **登记都在 `apply` 里一次完成**，不等 host 连接、不延迟到回调。以后构建只调用 `apply` 来记录登记，晚登记会让确认页和插件详情缺项。这两条由作者自查。
- 一插件只有一个前端入口、一个后台入口；要单独区分版本的功能拆成插件。
- `inject` 是字符串字面量数组，名字来自 SDK 的 `PLUGIN_SERVICES`；该半模型、视图用到的必需服务也写进去。用到了却没声明报错，声明了没用报警告。
- 配置从 `src/shared/index.ts` 导出 `config`，分类名等于自己的完整插件 id；核心短名只能由核心声明。当前未接入配置加载的插件不必建这一项。声明必须能静态核对：入口直接导出、按名字导出本地定义或导入值、从 shared 内的相对文件按名字重导出都支持（含别名）；值必须直接调用 `defineConfig({ … })`，顶层 `category` 用字面量或同文件顶层 const 字面量，允许 `as const`。不执行工厂函数、计算或跨文件分类名常量；核对不了时报「无法静态核对 config」。不支持星号导出；分类只在 shared 声明，一个插件只有一类，嵌套 schema 的 category 字段不受此规则约束。

### 检查和存量基线

`pnpm check:plugins` 随 `pnpm check` 和快检运行：复用 SDK 严格检查清单、核对目录和入口，查深路径导入、入口全局、浏览器存储、平台信息、剪贴板、组件类型和配置分类。导入只能用公开入口，合法子路径取自包的 `exports`。依赖方向和模型的平台隔离仍由依赖门禁、lint、类型检查负责。

扫描正式和示例插件时，跳过不含任何仓库文件（已跟踪或没被忽略的新文件）的目录，其余目录仍按插件检查，缺清单照常报错。

| 规则              | 检查内容                                                                     |
| ----------------- | ---------------------------------------------------------------------------- |
| `bundled-plugin`  | 每个出厂项必须对应 `plugins/<名字>/plugin.json`，且清单 id 与出厂项一致。    |
| `initial-version` | 第一次送 beta 前插件版本必须是 `0.0.0`；发版脚本升版本时要同时替换这条规则。 |

源码检查不执行插件：通过词法扫描排除注释，字符串中的示例代码不算能力访问；服务对照只认名为 `ctx` 的变量（含可选链）和从 ctx 解构服务；参数改名或直接在参数位置解构不参与对照。组件检查模型声明的 type，以及符合类型 id 格式的 type 字面量，不把 MIME 当组件。动态拼接、别名传播、从 navigator 解构属性仍需自查，不把静态检查当隔离机制。词法扫描依赖 `typescript/unstable/ast`，升级 TypeScript 时要复验源码扫描测试。

公共层检查只扫 `packages/*/src`、`apps/*/src` 的 TS/TSX 字符串和导入，禁止写实际清单中的插件 id、其类型 id 和插件包名。测试、测试夹具、testkit、注释不扫描；核心类型 id 和单独的命名空间前缀不算插件。入口的包依赖收紧留给后续构建需求。

现存违规在 `scripts/plugins-baseline.json` 按「规则|文件 → 处数」登记，仅允许下降。新增、增多报错；修掉后运行 `pnpm check:plugins --lower-baseline` 下调，命令不会增加额度。具体存量以基线文件为准；每个额外导出各计一处，后续迁移在各自需求内完成。

目前没有废弃项。第一次废弃服务、贡献或清单字段时，同一份需求在 SDK 的唯一声明上加 `deprecated: { since; use? }` 并补检查；移除声明后按未知项报错，不另建一份废弃名单。

### 创建骨架

```sh
pnpm new:plugin sample --author alice --spec 0120
pnpm install
```

作者必须显式指定，生成 `plugins/sample/`，插件 id 为 `alice.sample`。`--spec` 可选，给了才创建需求文档空模板；已有目录、已占用的编号不会覆盖；名称沿用 SDK 的插件 id 规则，`openatelier.core` 是核心保留身份，不能生成插件。骨架含当前接口级别、`0.0.0` 清单、最小卡片、字典、模型单测、类型检查配置和可入库的 e2e 说明；全部生成文件使用工作区 Prettier 配置格式化；按提示更新锁文件，和骨架一起提交，再交给组件开发分支。

作者写 `openatelier` 时脚本仅提示向出厂清单登记，不修改 `plugins/bundled.json`；登记前 `check:plugins` 会报 `reserved-namespace`；出厂清单由维护者通过独立需求修改。

## 清单 plugin.json

每个插件根目录一份，手写、入库；`packages/sdk/plugin.schema.json` 是它的 JSON Schema，`$schema` 指过去编辑器就有补全（改了 `sdk` 里清单的声明跑 `pnpm write:plugin-schema`）。

```jsonc
{
  "$schema": "../../packages/sdk/plugin.schema.json",
  "formatVersion": 1, // 清单格式版本，sdk 的 PLUGIN_MANIFEST_FORMAT
  "id": "carol.regex", // <作者>.<名字>，目录名就是 . 后面那段；openatelier. 只给出厂插件
  "version": "0.0.0", // 只写三段，通道和提交号由构建加
  "name": { "zh-CN": "正则", "en": "Regex" },
  "description": { "zh-CN": "试正则表达式", "en": "Try regular expressions" },
  "icon": "braces", // @openatelier/ui 图标表里的名字
  "engines": { "api": 1 }, // 至少要第几级插件接口
  "contributes": { "components": [{ "type": "carol.regex/tester" }] },
  "categories": ["tools"], // 最多两个
  "license": "Apache-2.0",
}
```

- **`contributes.components` 是对外的承诺**：列出插件登记的每个组件（弹层也算）的模型类型 id，都要以插件 id 开头。登记了清单里没有的组件，登记被拒；写了没登记的，状态里标出来。画布找不到某个组件时，外壳按它查出「需要插件『正则』」。卡片类型、设置页签、快捷键这些围绕组件的登记不写在清单里，由加载器记下来。
- **软件怎么读清单**：格式比软件新的不装，写「清单格式比软件新」；`engines.api` 比软件的插件接口级别高的不装；不认识的字段、贡献种类、分类跳过、记一条诊断，插件照装；`x-` 开头的字段留给作者和工具，不管；`requires`、`dependencies`、`permissions` 是保留名，写了就是清单写错。
- **以后怎么扩展**：同一个格式里只追加可选字段，加必填字段、改含义才把 `formatVersion` 加一并写转换；新的贡献种类、服务追加进 `sdk` 的 `CONTRIBUTION_KINDS`、`PLUGIN_SERVICES`；插件接口级别怎么加见 `packages/sdk/src/plugin-api.ts` 里 `PLUGIN_API_LEVEL` 的注释，用到新东西的插件把 `engines.api` 提到那一级。
- 插件的 `package.json` 不写 `version`，版本只在清单里；软件的版本号按 Git 历史算，见 [releasing.md 的版本号](releasing.md#版本号)。

## 出厂插件和角色

`plugins/bundled.json` 列随软件出厂的插件和它们的角色，只写 id 和角色，不写版本：`system`（引擎）在设置的「插件」页签里写「系统」、不能停用；`builtin`（其余出厂插件）能停用。不在里面的就是第三方。角色是软件认的、插件改不了：同样具体的渲染器第三方的排在出厂的前面，看的是加载器挂上的身份，不看 id。插件登记的设置页签不论角色都在「组件」一组，「系统」一组只有壳子登记的。加一个出厂插件、改角色，改这个文件。

## 能注册到哪些位置

| 位置                             | 怎么注册                                                                                                                                                                                      | 例子                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 组件：一张卡里的内容             | `ctx.components.register(defineComponent(…))`                                                                                                                                                 | `plugins/agent-tree`、`plugins/chat`                                |
| 「新增卡片」宫格里的一格         | `ctx.cardTypes.register(defineCardType(…))`                                                                                                                                                   | `plugins/agent-tree`                                                |
| 快捷键                           | 写在组件、弹层的 `shortcuts` 里；自动出现在设置的「快捷键」里，用户能改                                                                                                                       | `plugins/agent-tree`、`plugins/file-picker`                         |
| 在画布上哪都能按的快捷键         | `ctx.shortcuts.register({ id, title, keys, run })`，列在设置「快捷键」的外壳那一组，跟外壳的键一起查冲突                                                                                      | `plugins/files` 的 ⌘P                                               |
| 页签右键菜单的中间那段           | 写在组件的 `menus` 里，规矩见下面「右键菜单」                                                                                                                                                 | `plugins/chat`                                                      |
| 点一项打开别的东西，或者接住它   | 写在组件的 `opens`、`accepts` 里，命令里调 `ctx.open.request`                                                                                                                                 | `plugins/agent-tree` 发、`plugins/chat` 接                          |
| 设置页签                         | `ctx.settingsTabs.register(defineSettingsTab(…))`                                                                                                                                             | `tests/fixtures/plugins/test-settings`                              |
| 盖在整个窗口上的弹层             | `ctx.overlays.register(defineOverlay(…))`                                                                                                                                                     | `plugins/file-picker`                                               |
| 对话里某类条目、待处理请求怎么画 | `ctx.chatRenderers.register(defineChatRenderer(…))`                                                                                                                                           | `plugins/chat-renderers`                                            |
| 对话输入区的控件                 | `ctx.chatRenderers.addComposerControl(…)`                                                                                                                                                     | `plugins/chat`                                                      |
| 文件选择器的实现                 | `ctx.filePicker.register(…)`，同一时间只有一个                                                                                                                                                | `plugins/file-picker`                                               |
| 后台服务                         | `ctx.remote.provide(契约, 实现)`，在后台半里；服务名写成 `<插件 id>/<名字>`，名字用短横线写法（比如 `alice.req-board/board`），契约要写版本（`大.小`），放在两半共用的 `src/shared/` 里       | `tests/fixtures/plugins/demo-backend`                               |
| 插件自己的状态                   | 在 `shared/` 导出 `states`（`defineState` 造的声明的数组），两半用 `ctx.state` 读写                                                                                                           | `tests/fixtures/plugins/demo-backend`                               |
| 主题                             | `ctx.themes.register(defineTheme(…))`，每套一种明暗，颜色令牌要给全（`OPTIONAL_THEME_COLOR_NAMES` 里的可以不给，用同一种明暗的内置主题那一份）；`appearance.json` 的 `theme` 写它的 id 就用上 | 外壳的两套内置主题（`packages/client-core/src/appearance/themes/`） |

**打开场景**（`opens` 的键、`accepts` 里的项、`ctx.open.request` 的 `kind`）跟组件类型一样写成 `<插件 id>/<名字>`。只在自己插件里发、自己接的场景归插件自己（目录树的 `openatelier.files/file`）；几个插件之间都要发、要接的，由 `sdk` 在核心保留的 `openatelier.core/` 下定义，发的和接的都从 `sdk` 拿，谁也不认得谁：

| 场景                                      | `target`                                 | 谁发、谁接                                                           |
| ----------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------- |
| `AGENT_SCENE`（`openatelier.core/agent`） | `ConversationKey`：`{ hostId, agentId }` | agent对话树打开对话、agent对话框分叉时发；agent对话框接（需求 0119） |

不能拿别的插件的组件类型当场景：拆开或换掉那个插件，发的一方就接不住了。

`opens` 里画布上用的两种跳转（`new`、`bound`）可以带 `title`、`icon`，由打开的一方写成动作，比如目录树的「点开文件」。一个页签会打开好几种东西时，联动设置靠它分开各行，连线的标签也用它。不写时外壳用接收它的组件的名字、卡片类型的名字，不显示场景 id；图标表里认不出的图标名按没写处理。设置里往右开的（`next`）不写（需求 0152）。

能接场景的组件，模型的 `reveal` 用 `sdk` 的 `revealCommandOf(这张卡的 params, 说明)` 声明：`target` 就是外壳规范化过的 params，严格收；`hints` 收任何 JSON 值，认哪几项由实现定，认不出的当没给；风险 `read`、`internal`（需求 0124）。

不登记卡片类型、只靠打开请求打开的组件，用 `defaultSize` 说新开的卡想要多大（目录树里看文件的卡就是这样）。画待处理请求的按钮展开 `requestKeyProps('Enter')` 这类键，输入框空着时按键等于点它。

设置里的卡和画布上的卡是同一种组件：同一个 `defineComponent`、同一张登记表，只是摆在哪由设置页签写。三种摆法（一张卡、点一项往右开、自己摆左右上下）在 `test-settings` 里都有。

设置里最右边那张卡撑到窗口右边，前面的照页签写的档位宽（需求 0081）。卡宽了要换排法，用多出来的地方放真信息，不是把同样的东西拉开：视图看自己的 `size.width` 决定怎么排，比如「快捷键」起始那张宽的时候是各处并排的速查，右边开了一处的表、它缩窄以后是列表。`@openatelier/ui` 的设置零件里有并排的面板（`SettingsPanels`、`SettingsPanel`）、能亮一行的表（`SettingsTable`、`SettingsTableRow`、`SettingsTableDetail`），存进配置文件的一项用 `SettingsRow` 的 `configKey` 写出它在文件里的名字。

## 每个位置都一样的规矩

- **先 `define…`，再 `register`。** `define…` 在定义时就查写法，错了当场报错；`register` 只管登记。
- **id 写成 `<插件 id>/<名字>`**，同一个 id 登记两次报错。
- **登记跟着插件走。** 插件卸掉，它登记的东西自动撤掉，开着的卡变成「打不开」，装回来又好了；插件不用自己清理。
- **是谁登记的、谁发起的，由框架从 `ctx` 认**，不能自报。比如同样具体的渲染器第三方的排在出厂的前面，就是按登记方的身份排的。
- **模型和视图分开。** 状态和操作都在模型里，视图只负责画；卡片、弹层、设置都是这样。
- **命令的风险按它对应用里的东西（画布上的卡片和页签、文件、配置、对话）有什么影响定。** 不改这些的是 `read`，只动「怎么看」的也算：露出或跳到某一行、展开收起、选中、移动焦点、滚动、搜索和过滤、切页签、切画布、临时放大，这类状态顺手存进了页签内容或画布也一样。改东西但不丢数据的是 `safe`（新开页签、换文件夹、改布局）。另一个窗口在写这张画布时，这个窗口是只读的，画布页签里的模型 `read` 以外的命令一律不执行，只看风险，没有放行名单；弹层和设置里的卡不写画布，建模型时不看只读，只读窗口里照常执行。拿不准时问一句「只读窗口里做了、没存下来，用户会不会以为丢了东西」，会就不是 `read`。每个插件在模型旁边写一张风险表测试守着：用 testkit 的 `commandRisksOf(模型定义)` 读出每条命令的风险，跟表整表比对（`toEqual`），新加的命令没归类就红，不要自己再写一份读风险的帮手（例子见 `packages/workbench/src/settings/system-tabs/models/command-risks.test.ts`）。
- **出错只影响自己。** 一张卡的模型建不起来、视图画不出来，只在那一张里提示。
- **只依赖 `@openatelier/sdk` 和 `@openatelier/ui`**（测试另加 `@openatelier/testkit`），不引用别的插件。要用别的插件的能力，走它放在 `ctx` 上的服务或者打开请求。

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

想让插件能注册到一个新地方（比如状态栏、命令面板）时，照现有的登记表加一张，不在外壳里给某个组件开后门：

1. 在 `sdk` 里写 `define…` 和登记表的接口，挂到 `Context` 上。
2. 在 `client-core` 里写登记表的实现，照 `registries/card-type-registry.ts`：登记用 `ctx.effect`，变了通知界面。
3. 在 `workbench` 里把登记了的画出来；外壳自己要放在那里的东西，也经同一张表登记。
4. 在 `tests/fixtures/plugins/` 里放一个用它的测试夹具插件，测装上、卸掉。
5. 在上面「能注册到哪些位置」里加一行。
6. 把位置的名字追加进 `sdk` 的 `PLUGIN_SERVICES`（写 `since`、风险、说明）。插件接口级别照 `packages/sdk/src/plugin-api.ts` 里 `PLUGIN_API_LEVEL` 注释的规矩加一，`since` 写加完以后的级别。
7. 登记表的实现里把每次登记报给插件身份表（`roster.note(调用方的 fiber, 种类, id)`），「已安装」能列出谁登记了什么；要在清单里声明的贡献，在 `sdk` 的 `CONTRIBUTION_KINDS` 里追加一种。

这动的是公开接口，按 [development.md 的协议变更](development.md#协议变更)走。

## 前后两半怎么对接

页面用 `ctx.hosts.proxy(契约)` 调后台，参数写明 `hostId`。每台 host 的插件表只由连接层维护：`ctx.hosts.get(hostId).plugins`（也可按地址或本机连接读取），握手给初值，之后跟着 `plugins.installed` 变；`null` 是还没报告，`[]` 是确实没装。`pluginApi` 和 `safeMode` 来自握手，断线保留最后的信息，是否在线看 `state`。

`sdk` 的 `pluginLinkOf(plugins, pluginId, pageContract)` 给五种结果：`unknown`、`not-installed`、`not-running`、`contract-mismatch`、`linked`。先判断安装和运行，再比较双方都有的契约级别；没写契约只跳过级别比较。连接层按目标插件 id 从 `ctx.installedPlugins.list()` 的 `contract` 读页面级别；插件判断自己时也可以直接读自己的 `plugin.json`，示例计数卡使用这条路径。host 的级别从连接插件表读，两份不能互相覆盖。

`isPluginLinkUsable(link)` 统一判断 `linked` 和 `unknown` 是否允许调用；模型另结合连接状态算出按钮可用性，视图直接画模型状态。调用 `<插件 id>/<服务>` 时，连接层统一使用这条规则。方法遇到没装、没运行、不匹配时不发请求，回 `UNAVAILABLE`，详情包含 `reason`、`plugin` 及已有的双方级别；话题保留登记、等待恢复，不把这种等待当关闭。核心短名服务、老 host 的未知状态照常走原有流程。卡片用同一个纯函数显示原因，示例见 `tests/fixtures/plugins/demo-backend`。

## 系统剪贴板

前端入口的 `inject` 加上 `clipboard`，模型命令通过 `ctx.clipboard.writeText(text)` 写当前客户端设备的系统剪贴板；浏览器页面和 Mac 客户端共用接口，只写文字、不读取，服务风险为 `safe`。视图只派发模型命令，不直接访问 `navigator.clipboard`。

完整例子见 `tests/fixtures/plugins/demo-backend/src/client/models/counter.ts` 的 `copyCount`：命令声明 `risk: 'read'`、`runsInGesture: true`，实现先调用剪贴板，再捕获 `RemoteError` 保存失败状态，由视图按字典提示；普通编程错误继续抛出。不要在视图用 `void model.dispatch(...)` 时遗漏平台失败的处理。

写系统剪贴板不改应用里的东西，所以拷贝命令按上面「命令的风险」用 `read`，只读窗口里也能拷贝；按钮仅在没有可拷内容时禁用。`PLUGIN_SERVICES.clipboard` 仍标 `safe`：服务风险描述插件可以覆盖系统剪贴板的能力，与命令对应用数据的影响分开。

拷贝命令在声明里写 `runsInGesture: true`（需求 0165），在命令的第一次 `await` 之前发起写入，前面不要先等网络或弹层。同一个模型的命令平常按顺序一条一条跑，标了这一项的不进队列：视图在点击、按键的处理里调它，模型实例当场执行到第一个 `await`，不排在前面没跑完的命令后面（点击带来的用户激活只管几秒，前面排着一条几秒的命令，激活就过期了，写不进去）；它读到的是此刻的状态，前面排着的命令（比如右键没选中的行时先排的「选中它」）还没改出来，所以要对着哪一项由视图在入参里交；实现发起写入以后只记失败提示，不再等后台、改别的状态。只有要用户这一次操作才做得成的命令才标，别的命令照常排队。平台适配不预先查询权限、不加异步等待、不重试。平台 `has('clipboard')` 只说明 API 存在，不能保证有焦点、权限或用户激活。

失败统一拒绝为 `RemoteError`：`UNAVAILABLE` 是没有 API，`PERMISSION_DENIED` 是浏览器拒绝（权限、焦点或激活），`INTERNAL` 是其他平台错误，保留原错误消息及 cause。模型捕获后用 `sdk` 的 `clipboardFailureOf(error)` 认出是哪一种（别的码一律算 `INTERNAL`），转换成自己的失败状态和字典文案，用户可以重新点击。`runsInGesture` 只管「当场执行」，不是权限：只接受本人亲手操作的命令（技术方案第 9.4 节的 `userGestureOnly`）还没做，不把浏览器激活机制当作框架权限。

单测用 `createRecordingClipboard()`，把返回的 `clipboard` 传给 `createTestModel` 的服务选项；`writes` 记录每次尝试的原文（含失败），`failNext(code: ClipboardErrorCode)` 支持 `UNAVAILABLE`、`PERMISSION_DENIED`、`INTERNAL`，只让下一次失败。完整例子见 `tests/fixtures/plugins/demo-backend` 的 `copyCount` 命令。

## 插件自己的配置

用户要查看、手改和同步的设置放进配置。一个插件一类，在 `src/shared/index.ts` 导出 `config`，分类名必须等于插件 id：

```ts
import { defineConfig, z } from '@openatelier/sdk';

export const config = defineConfig({
  category: 'carol.regex',
  version: 1,
  schema: z.object({ isLive: z.boolean().default(false) }),
});
```

模型从 shared 导入声明，调用 `ctx.config.get(config)`、`ctx.config.update(config, changes)`、`ctx.config.watch(config, listener)`。配置值或者问题变化都会通知；观察返回取消函数，模型用 `ctx.effect` 管它。入口的 `inject` 加上 `config`。设置行用 `SettingsRow.configKey` 标出文件中的项名。真实加载与持久化的验证见 `tests/fixtures/plugins/test-cards` 的配置组件。

host 在插件启用、清单兼容且允许运行时加载 shared，登记配置后再起后台半；只有前端半的插件也能用。文件是 `config/plugins/<插件 id>.json`，首次写入带 `version` 和指向 `schemas/<插件 id>.schema.json` 的 `$schema`。手改文件会同步到页面，写错的项用默认值并报告问题。

插件停用时撤掉登记、保留文件；重新启用读回。后台半失败或重新加载不撤配置。声明不是 `defineConfig` 的结果、分类名不等于自己的 id，记配置诊断并跳过这一类。`shared` 本身加载失败（import 抛错，`defineConfig`、`defineState` 在定义时就抛错都算）记 `load-failed`（`field: shared`），配置和状态都登记不上，插件仍照常加载。重新加载只重来登记失败的那一样，登记好了的不撤。

权限由发起调用的一端按真实插件身份检查，组件模型也认到登记它的插件名下：所有插件能读核心分类（`general`、`keybindings`、`models`、`appearance`、`plugins`），只有出厂角色为 `system` 的插件能写；插件分类仅其自己能读写，越界抛 `PERMISSION_DENIED`。核心调用不限制。这是受信任插件之间防误用的约定，不是恶意代码隔离。

插件自己记的、只在这台机器上有意义的东西（最近打开、上次的位置）不放进配置，放进下一节的状态。

## 插件自己的状态

软件自己经常写、只在这台机器上有意义、用户不用看也不用改的东西放进状态。三样东西各管各的：

| 放哪               | 放什么                                     | 存在哪                                                        |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------- |
| 配置 `ctx.config`  | 用户要查看、手改、同步的设置               | host 的 `config/`，能手改                                     |
| 状态 `ctx.state`   | 插件自己记的、只在这台机器上有意义的       | host 的 `state/<插件 id>/<状态名>.json`，重开还在，两半都能用 |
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

两半都 import 这份声明当键，入口的 `inject` 加上 `state`：

```ts
const folders = ctx.state.get(recentFolders); // 同步；没存过、读不懂时是默认值
const stop = ctx.state.watch(recentFolders, () => {
  // 值变了，再 get
});
await ctx.state.update(recentFolders, (current) => [...current, folder].slice(-5));
```

- `get` 在值没变时每次给同一个冻结的对象，要改只能 `update`；视图拿它当快照是稳的。
- `update` 整份换：`updater` 拿到现在的值、交回新的值。交回的值先过一遍 JSON 再按声明校验，不合回 `INVALID_INPUT`，一次最多 1 MiB。客户端发现别的窗口刚改过，会取最新的重跑 `updater`，最多 3 次，还冲突回 `CONFLICT`——`updater` 不能有副作用。没连上本机 host 回 `UNAVAILABLE`。
- `watch` 返回取消的函数；调用方的上下文销毁时（插件卸掉、模型销毁）自动取消。
- 状态在第一次 `get`、`watch` 时才向本机 host 订。要在某个时刻同步读到 host 上的值（比如打开选择器时就定从哪个目录开始），在 `apply` 里 `watch` 它，插件装上就订着，host 一连上值就到；例子见 `plugins/file-picker` 的入口。
- 存下来的版本跟声明不一样（插件升级了）当读不懂：用默认值、记一条日志，不做迁移。
- host 在插件该跑的时候读 `shared`、登记 `states`，然后才起后台半；只有前端半的插件也登记。停用就撤，文件留着。`states` 不是数组、里面有不是 `defineState` 造的、名字重复，记诊断 `invalid-manifest`（`field: states`），整份不登记，插件照装。
- 认不出调用方是哪个插件的（外壳、核心代码）回 `PERMISSION_DENIED`：状态只有插件能用。

完整例子见 `tests/fixtures/plugins/demo-backend` 的后台半。

单测用 `@openatelier/testkit` 的 `createMemoryState()`，交给 `createTestModel` 的服务选项 `state`：读、校验、冻结跟真的走同一套，值变了才通知 `watch` 的；`write(声明, 值)` 当别的窗口改了，`failNextUpdate(error)` 让下一次 `update` 失败（比如离线的 `UNAVAILABLE`）。

## 还没有的

从目录安装、按版本加载、热重载随插件机制往后做；做好以后换的是怎么装，上面的写法不变。

## 插件怎么装上

### 页面

入口不 import 任何插件，只把两张表交给加载器 `ctx.installedPlugins`（需求 0106）：构建时 Vite 按 `plugins/bundled.json` 生成出厂插件表（每个有前端半的插件：清单内联、按包名 import 前端半），仅测试构建另按 `tests/fixtures/plugins/test-build.json` 生成夹具插件表，当第三方装。加载器对每个插件读清单、查格式和接口级别、查命名空间，import 前端半，起一个名字就是插件 id 的 fiber，挂上 `ctx.self`；import 失败、`apply` 抛错只有它不起，状态和原因在 `ctx.installedPlugins.list()` 里。

对本机 host，`ctx.installedPlugins` 跟着它的插件表走（需求 0111，只读 `ctx.hosts.local()` 的 `plugins`，不另订话题）：`list()` 把页面装着的和只有 host 报的（比如只有后台半的）合成一份，每一项带 host 的原样报告（`host`）和页面前端半自己的状态（`clientState`），`state` 取两边里更差的；host 对某个插件报 `disabled`、`safe-mode`，页面就停它的前端半（登记撤掉，卡变占位），其余状态不动前端半；装插件之前先读本地缓存的 `plugins` 配置，写了停用的一开始就不起。`setEnabled`、`reload` 经本机 host 的 `plugins` 服务，状态等 host 推回来，不另有只改页面的路。设置的「插件」页签读的就是它。

测试里装插件也走加载器：`@openatelier/testkit` 的 `installTestPlugins`、`createTestChatRenderers().install` 收清单和入口模块，跟页面上一样起名、挂身份。

### host

后台半由 host 的插件服务按出厂清单 `plugins/bundled.json` 装（需求 0107）：每个插件一个隔离的上下文，`ctx.self` 给它自己的 id、完整版本号和 host 上的私有目录 `dataDir`（起后台半之前按 0700 建好），`ctx.app` 给软件的版本、通道、插件接口级别和核心约定的位置 `paths`；`apply` 抛错只坏它自己，1 秒、2 秒后重起，连着 3 次失败停下，等「重新加载」；缺服务时等着，服务来了自动起。`config/plugins.json` 里写 `{ "plugins": { "<id>": { "enabled": false } } }` 就停用（系统插件停不了）；`OPENATELIER_SAFE_MODE=1` 起的 host 不起第三方插件。每个插件的状态经 `welcome.plugins` 和 `plugins.installed` 话题报给客户端，`plugins.setEnabled`、`plugins.reload` 改它。

服务名的归属：插件只能提供自己 id 下的 `<插件 id>/<名字>`；`agents` 这类短名只有核心和出厂清单 `provides` 里写明的出厂插件能提供，`host`、`fs`、`config`、`plugins` 只有核心能提供。

测试里起 host 时自己拼要装的插件（`apps/host/src/testing/test-candidates.ts` 的 `testCandidate`）；第三方插件的目录用 `host-core` 的 `readPluginDirectory` 读，照 `apps/host/src/testing/plugin-lab.ts`。

## 第 2 版：插件包和打包命令

插件机制第二版不再把插件编进软件：一个插件的一个版本打成一个签了名的 `.oaplugin` 包（zip），发到 GitHub Release，主机下载、核过以后装进插件仓（[specs/0241](specs/0241-skeleton-package.md)）。这一节写的是集成分支 `next/plugin-skeleton` 上已经有的打包这一半；上面各节说的第 1 版清单和装载方式，由换上新装载的那份需求（K3）整个换成第 2 版。

**插件目录**：源清单 `plugin.json` 写 `"formatVersion": 2`，字段见 `packages/protocol/src/plugin-manifest.ts` 的 `sourceManifestSchema`；`package.json` 的 `exports` 定入口——`.` 是前端部分，`./host` 是后台部分，`./shared` 是 `shared.js`（只许声明：契约、配置分类、状态），有哪个入口就有哪一部分。

**写插件的规矩**（打包时在 Node 里用替身 ctx 把两侧的 `apply` 各跑一遍，记下登记的东西写进产物清单，壳子不跑插件代码就能登记它；这几条守不住，记录就失败、打包失败）：

1. 登记在 `apply` 里**同步、无条件**地做：`ctx.components.register`、`ctx.cardTypes.register`、`ctx.services.provide`、`ctx.services.use`、`ctx.extensions.contribute` 都不能放在 `await` 之后，也不能「配置开着才登记」；`apply` 不能是 `async`。
2. 模块顶层不碰 DOM、不碰 `window`：记录在 Node 里跑。
3. 记录有时限，5 秒。
4. 开口子的插件要从某个入口（一般是 `shared`）导出 `defineExtensionPoint` 的结果：口子条目的结构（`entry`）打包时从它读成 JSON Schema。

打包时只认设计定的那几样 ctx 成员（上面第 1 条的，加上 `ctx.self`、`ctx.app`、`ctx.extensions.read`），别的成员在 `apply` 里一碰就报「打包时没有 ctx.X」：它们等插件触发以后才有。源清单里也可以直接写组件、卡片种类、往口子里插的条目，跟代码里登记的合起来，同一样东西两边写得不一样就打包失败；提供的服务要在源清单 `provides.services` 里声明（标题只在那里），版本、哪一侧跟契约对得上；`use` 的服务要写进 `requires.services`。系统插件开的口子要写 `allow`、`takeover`、`risk`，提供的服务的契约要写 `allow`；有后台部分要写 `capabilities`。

**打包**：`pnpm package:plugin <目录名或 id> [--previous <指纹>] [--out <目录>]`。用 Vite 的库模式构建，共享模块（`SHARED_MODULES`、`APP_SHARED_MODULES`）不打进包、只能按名字 import（深路径打包失败）；入口只能引插件目录里会进包的文件（`src/`、`i18n/`、`assets/` 下，测试和 `testing/` 这类测试帮手除外，规则在 `scripts/plugins/plugin-units.ts`）和 `node_modules` 里的第三方依赖，引了别的（测试帮手、`src/` 以外的代码、工作区里别的包）打包失败；去掉注释、不出 sourcemap，所以只改注释、只改测试时指纹不变。指纹跟 `--previous`（总清单里上一次发布的）一样就打一行 `{ id, fingerprint, publish: false }`、不出包；不一样才按插件自己的发布单元（大版本标签 `major/<插件 id>@`，路径规则见 `scripts/plugins/plugin-units.ts`）算版本号，打出 `out/plugins/<id>-<版本>.oaplugin` 和旁边的产物清单，再自己拆、自己核一遍。打出来的包没有签名。

**签名**：`pnpm sign:plugin <包>`，只在 GitHub 的 `publish` 环境里能用（私钥 `OA_INDEX_SIGNING_KEY`，跟总清单同一把钥匙、同一种签名文件 `plugin.sig`），签好的包原地换掉原来的。签名单独一步、不跟打包放在一起：打包要跑插件代码（构建、记录登记），跟私钥在同一个进程里就挡不住插件拿到它；签名这一步只碰包的字节，不跑插件代码，私钥读出来就从环境变量里删掉。流水线也分成构建、签名两个作业。

**总清单的条目**：`pnpm plugin:entry (<包> | --manifest <产物清单> --file <附件信息>) --index <当前总清单>`，`requires.plugins` 由要的服务、口子推出来，`minApp` 由发布流水线另算。

**装的时候怎么核**：`@openatelier/host-core/plugin-package` 的 `unpackPluginPackage` 先拆（拒越界路径、符号链接、重名、坏 zip、超过 1 GiB 或 5 万个文件），`verifyPluginPackage` 再过五关：包的 sha256、签名、每个文件不许多不许少、跟总清单条目一致和身份（`openatelier.` 开头要有我们的签名，系统插件还要总清单里写着是系统插件）、插件接口级别。
