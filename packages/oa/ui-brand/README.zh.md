---
description: "显示 OpenAtelier 桌面端名称并替换界面产品文案。"
kind: "package-reference"
---

# @openatelier/ui-brand

[English](README.md) | 中文

## 概述

这个私有浏览器插件替换空白对话页的图案，并向多语言服务注册桌面文案规则。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

构建时设置 `DSH_CLIENT_PRODUCT_NAME`。桌面组合加载这个插件并停用官方图案。本地构建和官方构建使用相同的插槽。

界面图标一律用 `@openatelier/ui-brand/client/icons` 的 `Icon` 画：`<Icon name='general/pin' />` 取 S8 里的图标名，`size` 可选（不给就按它自己的网格），旁边没有文字说明它做什么时给 `label`。所有包都从这一张表取；缺的图标加进这张表，不在别处另存一份。插件给的图标名先过 `iconNamed(name)`：表里没有的给 `status/warning`，一个坏名字不会弄坏画它的地方。菜单行按名字画表里的图标，用 `namedMenuIcon('<名字>')`，即右键菜单图标 `{ key: NAMED_MENU_ICON, value: '<名字>' }`；它的画法 `NamedMenuIcon` 由外壳登记一次，所有菜单共用。

2.0 里照 v1 样子画的部分（输入框、对话树）从同一张表取 v1 的图标：`lucide/<lucide 原名>` 是 v1 用过的 Lucide 图标、目录树切换目录用的 `folders` 和文件选择器用的那几个，任何尺寸线宽都保持 v1 的屏幕 1.25 像素，20 像素起 1.5；`cli/claude`、`cli/codex` 是 v1 的 CLI 标志，`cli/deepseek` 是 DSH 自己的鲸鱼标，别的 CLI 用 `lucide/bot`。颜色取 `@openatelier/ui-brand/client/v1-tokens` 的 `V1_TOKENS_CLASS`：把这个类加在照 v1 画的区域的根上，里面的规则只用它定义的 `--v-*`，即 v1 的尺寸和字体配外壳的颜色。卡片的卡头和页签也由这个模块画，画布的卡片和选栏上按钮时的预览用同一份：在 `V1_METRICS_CLASS` 之下，卡头加 `CARD_HEAD_CLASS`，每个页签加 `CARD_TAB_CLASS`，显示着的那个再加 `SHOWN_CARD_TAB_CLASS`；上层有 `data-focused` 时它是蓝的。都从这里取，不另留一份。

插件的图标只声明一次，记在它的包名下：用 `@openatelier/ui-brand/client/plugin-icons` 的 `declarePluginIcon(ctx, '@example/notes', { glyph: 'g-note', color: 'apricot' })`。画布、边栏、设置和插件页都从 `ctx.pluginIcons` 读，`PluginTile` 把它画在底板上。

颜色一律从 `@openatelier/ui-brand/client/palette` 的色板取名：`PALETTE_NAMES` 列出十种色（`sky`、`lime`、`apricot` 和它们的深浅档，`orchid`、`paper`、`graphite`），`paletteVar(name)` 给出画的时候用的 CSS 值；色板以外的名字画成石墨色。外壳的主题按 `paletteToken(name)` 给的变量名定义每一种色。画布另有九种色，是 openIdea 的项目色：`PROJECT_COLOR_NAMES` 按新画布取色的顺序列出（`purple` 在最前）。读取存储的字符串时，`projectColorOf` 将它校验为 `ProjectColorName`，不认识的值取默认紫色。组件之间传色名，绘制时才用 `projectColorVar(name)` 转成 CSS 值。

文件和文件夹的图标全软件用同一套，自带 Material；所有画 `FileTypeIcon` 的地方都跟着它。插件用 `ctx.fileIcons` 再加一套，类型在 `@openatelier/ui-brand/client/file-icons`：

```ts ignore-check
export const inject = ['fileIcons']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.fileIcons.register({
    id: 'plain', label: 'Plain',
    file: 'any', folder: 'shut', folderOpen: 'open',
    fileNames: { 'package.json': 'pack' },
    fileExtensions: { 'ts': 'code', 'test.ts': 'test' },
    folderNames: { src: 'source' },
    icons: { any: '<svg …/>', shut: '<svg …/>', open: '<svg …/>', pack: '<svg …/>', code: '<svg …/>', test: '<svg …/>', source: '<svg …/>' },
  }), 'plain file icons')
}
```

- 表里的名字写小写，匹配时不分大小写。文件先看全名，再看最长的扩展名，都没有就用 `file`。文件夹先看名字，再用 `folder` 或 `folderOpen`；`folderNamesOpen` 给展开时另一张。名字前面可以带上一级目录，如 `.github/workflows`，比单独的名字优先。
- `icons` 是 SVG 源码，当图片画，里面的脚本不会运行。
- `register` 返回撤销函数。撤掉正在用的那套，马上回到 Material；用户的选择留着，插件回来就恢复。`id` 已经有了会抛 `OA_FILE_ICON_THEME_EXISTS`。
- 有两套以上时，设置「通用 › 显示」和目录树的右键菜单里才出现「文件图标」。

Material 的图标表由 `openatelier/scripts/build-material-icons.ts` 从 `material-icon-theme` 包生成，再补上它按 VS Code 的语言才认得的几种扩展名（如 systemd 的 `service`），单独成一块，画第一个图标时才取。取到之前图标是空白，取不到就画 `FileTypeIcon` 自带的。

画布色块用 `@openatelier/ui-brand/client/canvas-square` 的 `CanvasSquare` 画：`<CanvasSquare color={canvas.color} size='button' />` 把画布色画成斜向渐变、中间白色默认画布图标，大小有 16（`chip`，选择器的组头）、20（`button`，画布按钮）、22（`naming`，取名卡，换色时渐变过去）、24（`row`，画布下拉的一行）。全软件只这一份，别处要画就从这里拿，不另存一份。

会滚动的地方用 `@openatelier/ui-brand/client/quiet-scroll` 的细滚动条：在一个根元素上加 `QUIET_SCROLL_CLASS`（根自己滚，或者里面有滚动的元素都行），再把 `followScrolling` 当它的 ref（ref 回调；手上是 ref 对象就写 `useEffect(() => followScrolling(element), [])`）。滑块 4px、槽 10px，只在它所在的滚动元素正在滚、或指针在这个滚动元素上时才显示，用高一层的那对颜色：`followScrolling` 给指针下的那个滚动元素打标记，指针跨过根的边时只重算这一个元素，不碰根底下的东西；面本身照 ui-theme 的规矩，仍按自己的高度重绑 `--dsh-scrollbar-thumb`。`FADING_ENDS_CLASS` 让列表在还有内容看不到的那一端淡出 16px。画布的卡和下拉、设置、通知、外壳的选择器、搜索面板都从这里拿，不另存一份。

<a id="understand-the-implementation"></a>
## 理解实现

Host 入口不加载服务。浏览器填入对话标记和原样保留子内容的外框。插件卸载时移除词条规则和两个插槽里的内容。

<a id="model-experience"></a>
## 模型体验

无。插件只改变界面文案和图案。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 预览说明提供中文和英文文案。其他语言使用通用的产品名替换规则。

<a id="dev-note"></a>
### 开发备注

改动插槽后，运行 `pnpm run gen-client-catalog`。
