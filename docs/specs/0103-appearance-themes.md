# 0103 外观：浅色、深色两套主题，字体和字号能配

> **状态：** 进行中
> **分支：** `feat/appearance-themes`

## 背景

界面的颜色、字号现在只有一套，而且一半写死在各处样式里：`packages/ui/src/theme.css` 的 `:root` 里有一批 `--oa-*` 变量，但 `theme.css` 之外还有约 490 处写死的颜色（`#hex`、`rgba(`）和 171 处写死的字号（`font-size: 12.5px` 这类，实际用了 14 种）；`color-scheme: dark` 写死；没有任何在运行时换颜色、换字号的代码；配置里也没有外观这一类。

维护者要的是：主题、字体、字号都能在设置里配。这一份把这套机制做出来，后面打磨对话树、目录树这些界面时，样式只用令牌，不再写死。

## 用户场景

1. 打开设置，系统组里多一个「外观」页签（在「通用」后面）：上面一块「主题」，三格缩略图：浅色、深色、跟随系统；下面一块「字体」，五行：界面字体、界面字号、内容字号、代码字体、代码字号。卡够宽时两块并排。
2. 点「浅色」：整个界面马上换成白底、浅灰外框、淡蓝选中；关掉再打开，第一眼就是浅色，不闪一下深色。点「深色」回到现在这套。
3. 选「跟随系统」：系统是浅色就用浅色，系统切到深色界面跟着变深。
4. 界面字号点「+」：导航、列表、按钮、页签的字一起变大，小字和标题按比例跟着变，列表的行跟着变高；对话正文和代码不跟着变，它们有自己的字号。
5. 界面字体、代码字体点开是一个下拉框：第一项是系统默认，下面是 Mac、Windows 系统自带的常见字体，每一项用它自己的字体画、右边写它通常在哪儿有；也能直接敲一串字体名，回车才存，Esc 撤回。
6. 两个页面开着时，在一个里换主题、改字号，另一个跟着变；手改 `appearance.json`，界面也跟着变；写错的项（比如字号写成 30）在页签顶上说清哪里错，这一项先用默认。
7. 以后装了带主题的插件，「主题」那一排多出几格；插件卸了，选着它的会先用同是深色（或浅色）的内置主题，配置不动，装回来自动换回去。

## 验收标准

### 主题

- [ ] 有两套内置主题：深色（现在这套，每个颜色值不变）、浅色（色值取自 GitHub Primer 的浅色）。每套主题只有一种明暗；显示名「浅色」「深色」（英文 Light、Dark）走字典，id 是 `openatelier.core/light`、`openatelier.core/dark`。
- [ ] 主题经登记位置 `ctx.themes` 登记，内置的两套也是；同一个 id 登记两次报错；登记跟着插件走，插件卸了自动撤掉。
- [ ] `defineTheme` 查写法：id 写错、缺一个颜色令牌、多一个不认识的、值不是颜色写法（含 `url(`、`;`、`{`、`}`、`<`、`>`、`\`）都当场报错，说清是哪一项。
- [ ] 选浅色、深色、跟随系统，整个界面马上换（外框、画布、卡片、设置页、右键菜单、弹层、代码块），`color-scheme` 跟着变；存进 `config/appearance.json` 的 `theme`。
- [ ] 跟随系统：系统浅色用浅色、深色用深色；系统切换时马上跟着换，不用重开。
- [ ] 配置里的主题 id 没登记（插件没装或卸了）：先用同一种明暗的内置主题（记不起是深是浅就用深色），「外观」页签顶上提示，配置文件不动；那个主题登记回来就换回去。
- [ ] 两套内置主题的对比度够：正文对卡片底至少 4.5:1；提示字、图标、焦点框至少 3:1；代码颜色至少 3:1（注释 2.3:1）。深色现有的两对差一点（提示字 3.00、菜单高亮白字 4.28），照原样不改色，测试里单列下限。

### 字体和字号

- [ ] 五项配置：`uiFont`、`uiFontSize`、`contentFontSize`、`codeFont`、`codeFontSize`；默认界面 16、内容 14、代码 14，界面和内容 10～21、代码 9～22，只许整数。
- [ ] 字阶六档按界面字号等比：界面字号 16 时是 12 / 14 / 16 / 18 / 22 / 28（`--oa-text-xs`、`-sm`、`-base`、`-lg`、`-xl`、`-2xl`），四舍五入到整像素，xs、sm 不小于 9；界面字号 13 时是 10 / 11 / 13 / 15 / 18 / 23。内容字号、代码字号是绝对值，不跟界面字号缩放；内容里的标题是内容字号的 8/7。
- [ ] 行高跟字号走：`--oa-row-compact` = 界面字号 × 1.5（四舍五入）+ 2，`--oa-row` = 同样 + 6；界面字号 16 时 26 / 30，13 时 22 / 26。
- [ ] 默认字体：界面是系统字体栈（不变）；代码是 `Monaco, monospace, 'PingFang SC', 'Microsoft YaHei'`：Mac 上用 Monaco，别的系统用系统默认的等宽字体，中文落到系统中文字体。用户填的字体后面自动接上默认栈；字体名去掉 `<>{}();` 和换行，最长 200 字。
- [ ] 配置写错（越界、不是整数、不是字符串）：只这一项用默认，页签顶上用现有的配置问题提示说出文件、位置；设置页的加减按钮到头就灰，写不出越界的值。
- [ ] 字体下拉框：自己画（不用浏览器的 `<datalist>`），弹层、悬停、键盘高亮跟着主题；第一项「系统默认」（代码字体是「默认」），候选只列 Mac、Windows 系统自带的常见几款，每项用它自己的字体画、右边写「通常在哪儿有」，当前项打勾；不判断本机有没有这个字体。能手敲一串字体名：敲的时候框里的字就用这串字体画，下拉最下面出一行「自定义」；回车或离开才存，Esc 先收起下拉、再按撤回。键盘：↓ 展开、↑↓ 移动、回车选、Tab 和点别处收起。
- [ ] 内容区里的按钮、输入框用界面字号，界面字号小、内容字号大的时候字也不被切。

### 运行时

- [ ] 外观每次都从配置、主题、系统深浅从头算出来，整块替换页面上唯一一个 `<style data-openatelier-appearance>`；连着应用多少次都只有一个、内容一样。
- [ ] 首屏不闪：页面 `<head>` 最前面的内联脚本把上次贴过的那段样式原样先贴上，主脚本还没跑时颜色、字号已经是上次的。第一次打开（本地还没有）时等主脚本跑起来再上色。
- [ ] 两个页面同步：一个里改主题、字号，另一个跟着变；手改 `appearance.json`，1 秒内生效。
- [ ] Mac 客户端的窗口底色跟着外框色走，记住上一次的，重开窗口先用它。

### 设置「外观」页签

- [ ] 页签在系统组「通用」之后，图标 `palette`；主题三格缩略图，每格用那套主题自己的颜色画，选中的描框打勾、正在用的标「正在用」，方向键能挑；字体五行，改过的行标「改过」、能单独恢复默认，「全部恢复默认」一次恢复五项；每行写出它在配置文件里的名字。
- [ ] 界面字号那一行写出现在的小字、正文、标题、列表行高各是多少。
- [ ] 设置搜索能搜到主题和五项字体字号，跳过来亮那一行。
- [ ] 浅色那一格下写一行「对话、文件选择器还在适配」：这一份没收那些插件写死的颜色。

### 令牌和迁移

- [ ] 颜色令牌按「用在哪」起名，约 80 个，见「设计」；`theme.css` 只留不随主题变的常量（间距、圆角、动效）和全局规则。
- [ ] 改名一次做完，整个仓库不留旧名：`--oa-font-size` → `--oa-text-base`，`--oa-font-size-small` → `--oa-text-sm`，`--oa-font-mono` → `--oa-font-code`，`--oa-highlight` → `--oa-wash-2`，`--oa-surface1`～`4` 按用途改，删掉没人用的 `--oa-page`、`--oa-surface0`；`@openatelier/ui` 的 `darkTheme` 改名 `themeTokens`。
- [ ] 外壳（`packages/workbench`）、`packages/ui`、系统设置页签（`plugins/settings`）、示例卡片的样式里没有写死的颜色和字号了，深色下看起来跟原来一样。
- [ ] 新门禁 `pnpm check:style-tokens`，进 `pnpm check` 的静态检查：样式里写死的颜色（`#hex`、`rgb()`、`rgba()`、`hsl()`、`hsla()`、`white`、`black`）和字号（`font-size`、`font` 简写里的 `px`、`em`、`rem`），TS 里写成字符串的颜色，都报出来；没收完的文件记在基线表 `scripts/style-tokens-baseline.json` 里，只许往下降（多了失败，少了也失败并提示把基线改小），新文件一处都不许有。对话树、目录树、文件选择器、对话输入区、渲染器这些插件这一份不收，它们的线开工时自己收。

## 已定的默认

- 默认主题深色，不默认跟随系统：维护者现在用的就是深色；浅色要等那些插件收完令牌才完整。
- 配置只有一项 `theme`（主题 id 或 `"system"`），不加「系统浅色时用哪套」「系统深色时用哪套」：每种明暗只有一套内置主题，两项没东西可选；以后要加是可选项，不破坏旧文件。
- 主题必须写全所有颜色令牌，不从几个基础色推：写全了好控对比度，少一个定义时就报错。
- 浅色的色值直接取 Primer（MIT）。维护者是在 codePilot 的 github 主题族里看中的这组颜色；codePilot 是 BUSL-1.1，不能把它的文件搬进来，核对过它那一份的值就是 Primer 7.x 的浅色，所以直接从 Primer 取，codePilot 只当参照，代码里不出现它的任何内容。
- 不内置字体：Monaco 是苹果专有字体，许可不允许再分发，所以不随应用带；Mac 用系统自带的 Monaco，别的平台用系统默认等宽字体。代码默认栈里 `monospace` 写在中文字体前面：反过来的话，Windows 上找不到 Monaco 就会整段用微软雅黑画，英文成了比例字体。
- 字阶 12 / 14 / 16 / 18 / 22 / 28：正文 16 时小字拉开两档才分得清，大标题不翻倍；界面字号 13 时正好回到现在的样子，想要现在的密度调到 13 就行。
- 行高 = 字的高度 + 固定留白：字号变大时留白不跟着胀，16 时每行只比现在高 4px。
- 字号范围照内部引擎客户端的外观设置：界面、内容 10～21，代码 9～22。
- 写错的配置报问题、用默认，不悄悄夹到范围里：配置错了尽早大声报错（[code-style.md](../code-style.md)）。
- 主题选择用缩略图，不用色块：一格色块看不出整体明暗和层次。
- 字体候选不判断本机有没有：网页里查不准（`document.fonts.check` 对没装的系统字体也说有），只写「通常在哪儿有」，再让每一项用它自己的字体画，没装的那一行就落成后备字体，一看就知道。
- 手敲字体名回车或离开才存：每敲一个字整个界面跟着抖不好。
- 第一版不做：代码高亮主题单选、内容宽度、强调色自选、紧凑模式、窗口缩放、背景图、预览区。
- 外观单开配置类 `appearance`，不并进 `general`：一个系统页签对应一类，改字号不惊动订 `general` 的地方。
- 第一次打开（本地还没有缓存）不提前上色，等主脚本：要在构建时算出默认那段样式，得在构建配置里引运行时的包，划不来；只有第一次会这样。

## 设计

动到 `sdk`、`client-core`、`host-core` 的导出，按[协议变更](../development.md#协议变更)在这一个分支里把受影响的插件一起改完。`protocol` 不用改：配置服务本来就按分类名走。

### 令牌

两层：不随主题变的常量留在 `packages/ui/src/theme.css`；随外观变的由运行时算好、贴到 `:root`。

**颜色**（每套主题都要给全；名字是 `--oa-<名字>`）：

| 组   | 令牌                                                                                                                                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 表面 | `chrome` 外框、`project-tint` 外框左上角项目色的晕、`canvas` 画布区、`canvas-edge`、`island` 卡片、`card-border`、`field` 和 `field-border` 输入框、`popover`、`menu` 和 `menu-border`、`scrim` 遮罩、`code-surface`、`code-border`、`code-gap` |
| 线   | `border` 卡片里的分隔线、`border-strong`、`outline`、`guide` 缩进参考线                                                                                                                                                                         |
| 文字 | `fg`、`fg-muted`、`fg-xmuted`、`icon`、`link`、`on-accent`                                                                                                                                                                                      |
| 状态 | `hover`、`hover-strong`、`selected`、`selected-focus`、`current-item`、`checked`、`checked-hover`、`focus-line`、`ring`、`drop`、`match`、`select` 和 `on-select` 菜单与列表的键盘高亮、`project`                                               |
| 叠加 | `wash-1`～`wash-4`（深色是白色叠加、浅色是正文色叠加，透明度各自调）、`shade`                                                                                                                                                                   |
| 强调 | `accent`、`accent-bright`、`danger`、`danger-strong`、`danger-soft`、`danger-soft-fg`、`warning`、`warning-soft`、`warning-soft-fg`、`success`、`info-soft`                                                                                     |
| 分类 | 卡片类型 9 色 `card-*`、文件类型 6 色 `file-*` 和压在上面的字 `on-file`                                                                                                                                                                         |
| 代码 | `code-fg`、`code-line-number`、`syntax-comment`、`-string`、`-number`、`-keyword`、`-type`、`-function`、`-property`、`-tag`、`diff-added`、`diff-removed`                                                                                      |
| 阴影 | `shadow-pop`、`shadow-float`（在主题的 `shadows` 里）                                                                                                                                                                                           |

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

/** 算好的外观：用的哪套主题、是不是跟随系统、是不是回退来的，和每个令牌的值。 */
export interface ResolvedAppearance {
  /* theme、kind、isSystem、fallbackFrom、colors、shadows、fonts、text、rows */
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

- `SettingsFontPicker`：可编辑的字体下拉框（combobox），弹层和高亮的样子跟 `PopupMenu` 共用一份样式。
- `darkTheme` 改名 `themeTokens`，里面的变量名跟着改。
- `theme.css` 只留常量和全局规则。

### host-core

配置列表加 `appearanceConfig`，给编辑器用的 `schemas/appearance.schema.json` 自动生成。

### 入口

- `apps/web`：页面 `<head>` 里的首屏脚本（源码 `src/boot/appearance-boot.ts`，构建时由 Vite 插件打成内联），读本地留着的上次那段样式原样贴上；`ctx.appearance` 变了整块替换 `<style>`、把这段样式留到本地；系统深浅用 `matchMedia` 听。
- `apps/desktop`：preload 多一个 `openatelierWindow.setBackgroundColor`，主进程收到外框色就换窗口底色、记进它自己的窗口状态，下次建窗口先用它。

### 插件

`plugins/settings` 登记「外观」页签。别的插件只跟着改名，写死的值不动。

### 考虑过、没选的

- 主题族带浅、深两份（codePilot 的做法）：要给每套凭空配另一半，或者处理选了缺的那一半；只有两套时一套一种最直接。
- 插件给几个基础色、其余推出来（内部引擎客户端插件主题的做法）：推出来的颜色难控对比度。
- 逐个 `setProperty` 改变量：80 多个变量要多次样式计算；整块换一个 `<style>` 一次完事，也不会越贴越多。
- 构建时算好默认那段样式内联进页面：构建配置要引运行时的包，只为第一次打开省一下上色，不划算。
- 用浏览器的 `<datalist>` 做字体候选：候选层是浏览器画在页面外的，样式改不了、跟不了主题，各浏览器行为还不一样。

### 出处和许可

- 深色：外框、卡片等表面色和代码颜色取自 One Dark Pro（MIT，Copyright (c) 2013-2022 Binaryify）的 Flat 变体，经 openidea 的主题插件 `ffgenius.one-dark-pro-theme` 0.0.3（见 [0009](0009-shell-polish.md)）；外框左上角的项目色晕照 openidea（Apache-2.0）。只借取值，不复制代码和文件。
- 浅色：取自 GitHub Primer primitives 7.17.1 的浅色（`@primer/primitives`，MIT，Copyright (c) 2018 GitHub Inc.）。只借取值，不引入这个包。
- 界面上不写 GitHub、Primer 的名字。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
