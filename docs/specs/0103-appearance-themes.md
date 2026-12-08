# 0103 外观：浅色、深色两套主题，字体和字号能配

> **状态：** 已完成
> **分支：** `feat/appearance-themes`

## 背景

界面的颜色、字号现在只有一套，而且一半写死在各处样式里：`packages/ui/src/theme.css` 的 `:root` 里有一批 `--oa-*` 变量，但 `theme.css` 之外还有约 490 处写死的颜色（`#hex`、`rgba(`）和 171 处写死的字号（`font-size: 12.5px` 这类，实际用了 14 种）；`color-scheme: dark` 写死；没有任何在运行时换颜色、换字号的代码；配置里也没有外观这一类。

维护者要的是：主题、字体、字号都能在设置里配。这一份把这套机制做出来，后面打磨对话树、目录树这些界面时，样式只用令牌，不再写死。

## 用户场景

1. 把 `config/appearance.json` 的 `theme` 改成浅色：用了令牌的地方马上换成白底、浅灰外框、淡蓝选中；关掉再打开，第一眼就是浅色，不闪一下深色。改回深色回到现在这套。外壳、设置页里还写死的颜色由需求 0105 收，对话、目录树这些插件由它们各自的线收。
2. `theme` 写 `"system"`：系统是浅色就用浅色，系统切到深色界面跟着变深。
3. 把 `uiFontSize` 调大：用了字号令牌的导航、列表、按钮、页签的字一起变大，小字和标题按比例跟着变，列表的行跟着变高；对话正文和代码不跟着变，它们有自己的字号。
4. 两个页面开着时，手改 `appearance.json`，两个都跟着变；写错的项（比如字号写成 30）报配置问题，这一项先用默认。
5. 以后装了带主题的插件，`ctx.themes` 里多出几套；插件卸了，选着它的会先用同是深色（或浅色）的内置主题，配置不动，装回来自动换回去。
6. 在设置里点着选主题、改字体字号的「外观」页签是需求 0104，这一份只做它要用的机制。

## 验收标准

### 主题

- [x] 有两套内置主题：深色（现在这套，每个颜色值不变）、浅色（色值取自 GitHub Primer 的浅色）。每套主题只有一种明暗；显示名「浅色」「深色」（英文 Light、Dark）走字典，id 是 `openatelier.core/light`、`openatelier.core/dark`。
- [x] 主题经登记位置 `ctx.themes` 登记，内置的两套也是；同一个 id 登记两次报错；登记跟着插件走，插件卸了自动撤掉。
- [x] `defineTheme` 查写法：id 写错、缺一个颜色令牌、多一个不认识的、值不是颜色写法（含 `url(`、`;`、`{`、`}`、`<`、`>`、`\`）都当场报错，说清是哪一项。
- [x] `theme` 写浅色、深色或 `"system"`，`:root` 上的颜色令牌整套马上换，`color-scheme` 跟着变。
- [x] 跟随系统：系统浅色用浅色、深色用深色；系统切换时马上跟着换，不用重开。
- [x] 配置里的主题 id 没登记（插件没装或卸了）：先用同一种明暗的内置主题（记不起是深是浅就用深色），`ctx.appearance.current().missingThemeId` 写出那个 id 给设置页提示，配置文件不动；那个主题登记回来就换回去。
- [x] 两套内置主题的对比度够：正文对卡片底至少 4.5:1；提示字、图标、焦点框至少 3:1；代码颜色至少 3:1（注释 2.3:1）。深色现有的两对差一点（提示字 3.00、菜单高亮白字 4.28），照原样不改色，测试里单列下限。

### 字体和字号

- [x] 五项配置：`uiFont`、`uiFontSize`、`contentFontSize`、`codeFont`、`codeFontSize`；默认界面 16、内容 14、代码 14，界面和内容 10～21、代码 9～22，只许整数。
- [x] 字阶六档按界面字号等比：界面字号 16 时是 12 / 14 / 16 / 18 / 22 / 28（`--oa-text-xs`、`-sm`、`-base`、`-lg`、`-xl`、`-2xl`），四舍五入到整像素，xs、sm 不小于 9；界面字号 13 时是 10 / 11 / 13 / 15 / 18 / 23。内容字号、代码字号是绝对值，不跟界面字号缩放；内容里的标题是内容字号的 8/7。
- [x] 行高跟字号走：`--oa-row-compact` = 界面字号 × 1.5（四舍五入）+ 2，`--oa-row` = 同样 + 6；界面字号 16 时 26 / 30，13 时 22 / 26。
- [x] 默认字体：界面是系统字体栈（不变）；代码是 `Monaco, monospace, 'PingFang SC', 'Microsoft YaHei'`：Mac 上用 Monaco，别的系统用系统默认的等宽字体，中文落到系统中文字体。用户填的字体后面自动接上默认栈；字体名去掉 `<>{}();` 和换行，最长 200 字。
- [x] 配置写错（越界、不是整数、不是字符串）：只这一项用默认，经现有的配置问题报出文件、位置。

### 运行时

- [x] 外观每次都从配置、主题、系统深浅从头算出来，整块替换页面上唯一一个 `<style data-openatelier-appearance>`；连着应用多少次都只有一个、内容一样。
- [x] 首屏不闪：页面 `<head>` 最前面的内联脚本把上次贴过的那段样式原样先贴上，主脚本还没跑时颜色、字号已经是上次的。第一次打开（本地还没有）时等主脚本跑起来再上色。
- [x] 两个页面同步：手改 `appearance.json`，开着的页面 1 秒内都生效。
- [x] Mac 客户端的窗口底色跟着外框色走，记住上一次的，重开窗口先用它。

### 令牌和门禁

- [x] 颜色令牌按「用在哪」起名，88 个颜色加 2 个阴影，见「设计」；`theme.css` 只留不随主题变的常量（间距、圆角、动效）和全局规则。
- [x] 改名一次做完，整个仓库不留旧名：`--oa-font-size` → `--oa-text-base`，`--oa-font-size-small` → `--oa-text-sm`，`--oa-font-mono` → `--oa-font-code`，`--oa-highlight` → `--oa-wash-2`，`--oa-surface1`～`4` 按用途改，删掉没人用的 `--oa-page`、`--oa-surface0`；`@openatelier/ui` 的 `darkTheme` 改名 `themeTokens`。改名后深色下看起来跟原来一样，只有原来用 `--oa-surface1`、`--oa-surface2` 的三处换成用途相近的 `wash-1`、`code-surface`，颜色差一点。
- [x] 新门禁 `pnpm check:style-tokens`，进 `pnpm check` 的静态检查：样式里写死的颜色（`#hex`、`rgb()`、`rgba()`、`hsl()`、`hsla()`、`white`、`black`）和字号（`font-size`、`font` 简写里的 `px`、`em`、`rem`），TS 里写成字符串的颜色，都报出来；现在仓库里所有写死处按文件记进基线表 `scripts/style-tokens-baseline.json`，只许往下降（多了失败，少了也失败并提示把基线改小），新文件一处都不许有。收这些写死处的是需求 0105（外壳、`ui`、设置页签、示例卡片）和各插件自己的线。

## 已定的默认

- 默认主题深色，不默认跟随系统：维护者现在用的就是深色；浅色要等那些插件收完令牌才完整。
- 配置只有一项 `theme`（主题 id 或 `"system"`），不加「系统浅色时用哪套」「系统深色时用哪套」：每种明暗只有一套内置主题，两项没东西可选；以后要加是可选项，不破坏旧文件。
- 主题必须写全所有颜色令牌，不从几个基础色推：写全了好控对比度，少一个定义时就报错。这一份以后加的令牌可以不给，不给的用同一种明暗的内置主题那一份，先写好的主题不会因为多了令牌就登记不上（需求 0143）。
- 浅色的色值直接取 Primer（MIT）。维护者是在 codePilot 的 github 主题族里看中的这组颜色；codePilot 是 BUSL-1.1，不能把它的文件搬进来，核对过它那一份的值就是 Primer 7.x 的浅色，所以直接从 Primer 取，codePilot 只当参照，代码里不出现它的任何内容。
- 不内置字体：Monaco 是苹果专有字体，许可不允许再分发，所以不随应用带；Mac 用系统自带的 Monaco，别的平台用系统默认等宽字体。代码默认栈里 `monospace` 写在中文字体前面：反过来的话，Windows 上找不到 Monaco 就会整段用微软雅黑画，英文成了比例字体。
- 字阶 12 / 14 / 16 / 18 / 22 / 28：正文 16 时小字拉开两档才分得清，大标题不翻倍；界面字号 13 时正好回到现在的样子，想要现在的密度调到 13 就行。
- 行高 = 字的高度 + 固定留白：字号变大时留白不跟着胀，16 时每行只比现在高 4px。
- 字号范围照内部引擎客户端的外观设置：界面、内容 10～21，代码 9～22。
- 写错的配置报问题、用默认，不悄悄夹到范围里：配置错了尽早大声报错（[code-style.md](../code-style.md)）。
- 第一版不做：代码高亮主题单选、内容宽度、强调色自选、紧凑模式、窗口缩放、背景图、预览区。
- 外观单开配置类 `appearance`，不并进 `general`：一个系统页签对应一类，改字号不惊动订 `general` 的地方。
- 第一次打开（本地还没有缓存）不提前上色，等主脚本：要在构建时算出默认那段样式，得在构建配置里引运行时的包，划不来；只有第一次会这样。
- 拆成三份先后合：这一份是机制和改名，需求 0104 是设置页签，需求 0105 收外壳、`ui`、设置页签、示例卡片的写死值；0104、0105 都从这一份的分支开出去，这一份先合。

## 设计

动到 `sdk`、`client-core`、`host-core` 的导出，按[协议变更](../development.md#协议变更)在这一个分支里把受影响的插件一起改完。`protocol` 不用改：配置服务本来就按分类名走。

### 令牌

两层：不随主题变的常量留在 `packages/ui/src/theme.css`；随外观变的由运行时算好、贴到 `:root`。

**颜色**（每套主题都要给全，后加的可以不给的见需求 0143；名字是 `--oa-<名字>`）：

| 组     | 令牌                                                                                                                                                                                                                                            |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 表面   | `chrome` 外框、`project-tint` 外框左上角项目色的晕、`canvas` 画布区、`canvas-edge`、`island` 卡片、`card-border`、`field` 和 `field-border` 输入框、`popover`、`menu` 和 `menu-border`、`scrim` 遮罩、`code-surface`、`code-border`、`code-gap` |
| 线     | `border` 卡片里的分隔线、`border-strong`、`outline`、`guide` 缩进参考线                                                                                                                                                                         |
| 文字   | `fg`、`fg-muted`、`fg-xmuted`、`icon`、`link`、`on-accent`                                                                                                                                                                                      |
| 状态   | `hover`、`hover-strong`、`selected`、`selected-focus`、`current-item`、`checked`、`checked-hover`、`focus-line`、`ring`、`drop`、`match`、`select` 和 `on-select` 菜单与列表的键盘高亮、`project`                                               |
| 叠加   | `wash-1`～`wash-4`（深色是白色叠加、浅色是正文色叠加，透明度各自调）、`shade`                                                                                                                                                                   |
| 强调   | `accent`、`accent-bright`、`danger`、`danger-strong`、`danger-soft`、`danger-soft-fg`、`warning`、`warning-soft`、`warning-soft-fg`、`success`、`info-soft`、`info`（需求 0143 加的，主题可以不给）                                             |
| 分类   | 卡片类型 9 色 `card-*`、文件类型 6 色 `file-*` 和压在上面的字 `on-file`                                                                                                                                                                         |
| 代码   | `code-fg`、`code-line-number`、`syntax-comment`、`-string`、`-number`、`-keyword`、`-type`、`-function`、`-property`、`-tag`、`diff-added`、`diff-removed`                                                                                      |
| 数据图 | `chart-1`～`chart-6` 数据图的系列色，按先后给各列（需求 0143 加的，主题可以不给）                                                                                                                                                               |
| 装饰光 | `glow-1`～`glow-3` 装饰用的绿、蓝、紫三色（空对话的光团、大标题的渐变、连线和输入框的光圈），`glow-spark` 光里最亮的点（需求 0149 加的，主题可以不给）                                                                                          |
| 阴影   | `shadow-pop`、`shadow-float`（在主题的 `shadows` 里）                                                                                                                                                                                           |

原来写死 `#3574f0` 的三种用途分开：菜单高亮用 `select`，未读点、右键对着的那圈线用 `project`，主按钮用 `accent`。浅色的菜单高亮是淡蓝底深色字，所以有 `on-select`。

**字号、行高、字族**（随用户设置）：`--oa-text-xs`、`-sm`、`-base`、`-lg`、`-xl`、`-2xl`、`-content`、`-content-lg`、`-code`；`--oa-row-compact`、`--oa-row`；`--oa-font-ui`、`--oa-font-code`。

### sdk

```ts
/** 主题的明暗。 */
export const THEME_KINDS = ['light', 'dark'] as const;
export type ThemeKind = (typeof THEME_KINDS)[number];
/** 颜色令牌的名字，唯一来源；`ThemeColors` 由它生成。 */
export const THEME_COLOR_NAMES = ['chrome', 'project-tint' /* … */] as const;
export type ThemeColors = Readonly<Record<(typeof THEME_COLOR_NAMES)[number], string>>;
export const THEME_SHADOW_NAMES = ['shadow-pop', 'shadow-float'] as const;
export type ThemeShadows = Readonly<Record<(typeof THEME_SHADOW_NAMES)[number], string>>;

export interface ThemeDefinition {
  readonly id: string; // <插件 id>/<名字>
  readonly title: DisplayText; // 设置里显示的名字
  readonly kind: ThemeKind;
  readonly colors: ThemeColors;
  readonly shadows: ThemeShadows;
}
/** @throws id 写错、缺令牌、多令牌、值不是颜色写法时 */
export function defineTheme(theme: ThemeDefinition): ThemeDefinition;

/** 主题登记表 `ctx.themes`。 */
export interface ThemeRegistry {
  /** @throws 同一个 id 登记过时 */
  register(theme: ThemeDefinition): () => Promise<void>;
  list(): readonly ThemeDefinition[];
  get(id: string): ThemeDefinition | undefined;
  subscribe(listener: () => void): () => void;
}

/** 外观配置：`config/appearance.json`。 */
export const appearanceConfig = defineConfig({ category: 'appearance', version: 1, schema });
export const SYSTEM_THEME = 'system';
export const LIGHT_THEME_ID = 'openatelier.core/light';
export const DARK_THEME_ID = 'openatelier.core/dark';

/** 算好的外观：用的哪套主题、是不是跟随系统、配置里写的主题是不是没登记，和字族、字号、行高的值。 */
export interface ResolvedAppearance {
  readonly theme: ThemeDefinition;
  readonly kind: ThemeKind;
  readonly isSystem: boolean;
  readonly systemKind: ThemeKind; // 系统现在是深是浅，没选跟随系统时也有
  readonly missingThemeId: string | null;
  readonly fonts: { readonly ui: string; readonly code: string };
  readonly text: Readonly<Record<TextSizeName, number>>;
  readonly rows: { readonly compact: number; readonly regular: number };
}
/** `ctx.appearance`：现在的外观，变了通知。 */
export interface AppearanceService {
  current(): ResolvedAppearance;
  watch(listener: () => void): () => void;
}
```

`ctx.themes`、`ctx.appearance` 挂进 cordis 的 `Context`。

### client-core

- `ThemeRegistryService`（`ctx.themes`），照卡片类型登记表写；`WorkbenchRuntime` 建好后外壳把两套内置主题登记进去。两套主题的数据也在这里（`appearance/themes/`），文件头写出处和许可。
- `resolveAppearance(input)`：纯函数，从配置的值、找主题的函数、系统深浅算出 `ResolvedAppearance`；不看上一次的结果，所以重复算结果一样。
- `appearanceStyleText(resolved)`：纯函数，拼一整段 `:root{color-scheme:…;--oa-…:…}`。
- `AppearanceService`（`ctx.appearance`）：订 `ctx.config` 的 `appearance`、登记表、平台给的「系统现在是深是浅」（`ColorSchemeSource`：`current()`、`subscribe()`），变了重算、通知。

### ui

- `darkTheme` 改名 `themeTokens`，里面的变量名跟着改。
- `theme.css` 只留常量和全局规则。

### 门禁

`scripts/check-style-tokens.ts`（`pnpm check:style-tokens`，`pnpm check` 静态检查里的「写死的颜色和字号」）。

- **查哪些**：`packages/`、`plugins/`、`apps/`、`tests/fixtures/plugins/` 下的 `.css`、`.ts`、`.tsx`；主题数据（`packages/client-core/src/appearance/themes/`）和测试文件（`*.test.ts(x)`）不查。
- **算哪些**：样式声明的值里每个颜色（`#hex`、`rgb(`、`rgba(`、`hsl(`、`hsla(`、`white`、`black`）算一处；`font-size`、`font` 的值里有 `px`、`em`、`rem` 的，一条声明算一处；TS 的字符串里每个颜色（`#hex`、`rgb(` 这类）算一处。注释里的不算。
- **放行**：同一行写 `/* style-tokens: <理由> */`（TS 里 `// style-tokens: <理由>`），理由不能空。只给图形里的字这类确实不该跟主题、字号变的地方用；`grep style-tokens:` 能找出所有放行处。
- **基线**：`scripts/style-tokens-baseline.json`，「路径 → 处数」，开工时记下仓库里所有写死处（49 个文件、723 处）。每个文件跟基线比：多了失败，列出那个文件的每一处；新文件有一处就失败；少了、收完了也失败，提示改小基线。
- **降基线**：收完一批，跑 `pnpm check:style-tokens --lower-baseline`，它只把基线改小、删掉降到 0 的文件，不会改大；改好的基线表跟迁移放在同一个提交里。需求 0105 和各插件的线都这样降。
- 加这一项门禁改了门禁的组成，`scripts/lib/check-receipt.ts` 的 `RECEIPT_VERSION` 从 2 升到 3，这一份要单合，不能攒批。

### 测试

组件测试不起整个页面，没人贴外观；浏览器测试项目的 `setupFiles` 先贴一份默认外观（`packages/testkit/src/default-appearance.ts`：深色，界面 16、内容 14、代码 14），跟第一次打开看到的一样。为此 `client-core` 导出 `BUILT_IN_THEMES`、`resolveAppearance`，给 `testkit` 用。

### host-core

配置列表加 `appearanceConfig`，给编辑器用的 `schemas/appearance.schema.json` 自动生成。

### 入口

- `apps/web`：页面 `<head>` 里的首屏脚本（源码 `src/boot/appearance-boot.ts`，构建时由 Vite 插件打成内联），读本地留着的上次那段样式原样贴上；`ctx.appearance` 变了整块替换 `<style>`、把这段样式留到本地；系统深浅用 `matchMedia` 听。
- `apps/desktop`：preload 多一个 `openatelierWindow.setBackgroundColor`，主进程收到外框色就换窗口底色、记进它自己的窗口状态，下次建窗口先用它。

### 插件

插件只跟着改名，写死的值不动。

### 考虑过、没选的

- 主题族带浅、深两份（codePilot 的做法）：要给每套凭空配另一半，或者处理选了缺的那一半；只有两套时一套一种最直接。
- 插件给几个基础色、其余推出来（内部引擎客户端插件主题的做法）：推出来的颜色难控对比度。
- 逐个 `setProperty` 改变量：80 多个变量要多次样式计算；整块换一个 `<style>` 一次完事，也不会越贴越多。
- 构建时算好默认那段样式内联进页面：构建配置要引运行时的包，只为第一次打开省一下上色，不划算。

### 出处和许可

- 深色：外框、卡片等表面色和代码颜色取自 One Dark Pro（MIT，Copyright (c) 2013-2022 Binaryify）的 Flat 变体，经 openidea 的主题插件 `ffgenius.one-dark-pro-theme` 0.0.3（见 [0009](0009-shell-polish.md)）；外框左上角的项目色晕照 openidea（Apache-2.0）。只借取值，不复制代码和文件。
- 浅色：取自 GitHub Primer primitives 7.17.1 的浅色（`@primer/primitives`，MIT，Copyright (c) 2018 GitHub Inc.）。只借取值，不引入这个包。
- 界面上不写 GitHub、Primer 的名字。

## 验收记录

| 验收标准                                                 | 怎么验的                                                                                                                                                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 两套内置主题、一套一种明暗、显示名走字典、id             | `packages/client-core/src/appearance/themes/themes.test.ts`「明暗、显示名」「深色就是原来 theme.css 里那一套：原来有的令牌值一个没改」（逐值对过原 `theme.css`，`selected` 改回 `#323842`）；浅色每个值的出处写在 `themes/light.ts` 行尾                |
| `ctx.themes` 登记、重复报错、跟着插件走                  | `packages/client-core/src/registries/theme-registry.test.ts` 两条；`appearance-service.test.ts`「选的插件主题卸了…装回来换回去」                                                                                                                        |
| `defineTheme` 查写法                                     | `packages/client-core/src/appearance/themes/define-theme.test.ts` 七条（缺、多、id、明暗、非颜色写法、阴影、卡片类型颜色）                                                                                                                              |
| `theme` 改了整套马上换、`color-scheme` 跟着变            | 端到端 `tests/e2e/settings/appearance.spec.ts`「手改 appearance.json…」：真 host，`color-scheme`、`--oa-chrome` 在两个页面都换；`apps/web/src/appearance.test.ts`「现在贴一次…配置变了整块再换」                                                        |
| 跟随系统                                                 | 端到端「跟随系统」（`emulateMedia` 切深浅）；`packages/client-core/src/appearance/resolve-appearance.test.ts`「跟随系统」；`appearance-service.test.ts`「跟随系统：系统切深浅时跟着换」「选的是固定主题：…照样通知」（`systemKind`）                    |
| 主题没登记：同明暗的内置主题、`missingThemeId`、配置不动 | `packages/client-core/src/appearance/resolve-appearance.test.ts`「配置里的主题没登记…不知道深浅就用深色」；`appearance-service.test.ts`「选的插件主题卸了…」                                                                                            |
| 对比度                                                   | `packages/client-core/src/appearance/themes/themes.test.ts`「$id：每一对的对比度够」，31 对，深色两对单列下限 2.99、4.25                                                                                                                                |
| 五项配置、默认值、范围、只许整数                         | `packages/sdk/src/config-categories.test.ts`「什么都没写…」「越界、不是整数、类型不对的项只这一项用默认」；`packages/host-core/src/config/host-config.test.ts`「外观也是一类配置…」                                                                     |
| 字阶                                                     | `packages/client-core/src/appearance/resolve-appearance.test.ts`「默认：…12 / 14 / 16 / 18 / 22 / 28…」「字阶按界面字号等比…13 时回到原来的样子…」「内容、代码字号不跟界面字号缩放」                                                                    |
| 行高                                                     | `packages/client-core/src/appearance/resolve-appearance.test.ts`「行高 = 界面字号 × 1.5 + 固定留白…」                                                                                                                                                   |
| 默认字体和用户字体                                       | `packages/sdk/src/appearance.test.ts` 三条（清洗、接默认栈、代码默认栈的次序）；`resolve-appearance.test.ts`「字体：没填用默认栈…」                                                                                                                     |
| 配置写错只这一项用默认、报问题                           | `host-config.test.ts`「外观写错的项只这一项用默认，报出是哪一项」（`problems` 给出 `uiFontSize`）；端到端里写 `uiFontSize: 30` 时界面仍是 16px                                                                                                          |
| 整块替换唯一的 `<style>`                                 | `packages/client-core/src/appearance/appearance-style.test.ts`「同样的外观拼出来一模一样…」；`apps/web/src/boot/appearance-boot.test.ts`「…再贴是整块换，始终只有一个」；端到端换主题后数出来只有一个                                                   |
| 首屏不闪                                                 | 端到端「…重新打开主脚本还没跑就是上次的样子」：拦住打包出来的 `assets/*.js` 再开，`--oa-chrome`、字号已经是上次的；`apps/web/build.test.ts` 查首屏脚本是 `<head>` 里头一个、在样式之前；`appearance-boot.test.ts` 三条（有、没有、存储不让读）          |
| 两个页面同步、1 秒内生效                                 | 端到端「手改 appearance.json：开着的两个页面 1 秒内都整块换…」                                                                                                                                                                                          |
| Mac 窗口底色                                             | Mac 客户端测试 `tests/desktop/appearance.spec.ts`（窗口底色跟着换、记进 `desktop/window-background.json`）；`apps/desktop/src/window-background.test.ts`（重开读得到、坏了当没有、一样不重写）；`apps/web/src/desktop-bridge.test.ts`（只收 `#rrggbb`） |
| 令牌命名、`theme.css` 只留常量                           | `THEME_COLOR_NAMES` 是唯一来源，`define-theme.test.ts` 查主题给全；`theme.css` 里一个颜色、字号都没有（门禁基线里没有它）                                                                                                                               |
| 改名一次做完                                             | `git grep -E -- '--oa-(font-size                                                                                                                                                                                                                        | font-mono | highlight | surface[0-4] | page)'` 只剩本文档里的改名说明；浏览器单测全量跑过（贴默认外观后，深色下断言颜色的组件测试照旧过） |
| `check:style-tokens` 门禁和基线                          | `scripts/check-style-tokens.test.ts` 17 条（查哪些文件、颜色、字号、注释和选择器不算、放行、TS 字符串、多了少了新文件、改小不改大、基线表格式）；`scripts/lib/gate-plan.test.ts` 11 项；分支上 `pnpm check:style-tokens` 通过（49 个文件、723 处）      |

另外两处：

- 维护者的 Mac mini 上家目录和废纸篓在外置卷上，`packages/host-core/src/fs/trash.test.ts`、`apps/host/src/file-service.test.ts` 里真移进废纸篓的用例原来把文件建在系统盘的临时目录里，跨卷移不进去。这份分支顺手修了测试（把这类文件建在废纸篓所在的卷上），这台机器上的门槛靠它通过；产品代码没动。
- 端到端 `tests/e2e/file-tree/file-tree.spec.ts` 的 0087 那条改了：默认界面字号 16 以后，没打开文件夹的目录树卡在默认大小下装不下「最近打开」列表，第二项的 × 在卡的下边外面，不滚动的点击点不到。改成先只在卡里滚到它（不动画布）再点；卡里的占位本来就能滚。
