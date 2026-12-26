---
description: "浮在 OpenAtelier 画布上的设置面板。"
kind: "package-reference"
---

# @openatelier/settings

[English](README.md) | 中文

## 概述

这个私有浏览器插件在画布上方的面板里列出设置的各页。每一页的内容由管那些设置的插件来画。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包提供浏览器服务 `ctx.settingsPanel`，类型和页的编号从 `./client/contract` 引入。注入 `settingsPanel` 后调用 `open(SETTINGS_PAGES.models)` 可打开某一页。栏上的齿轮和 `settings.open` 命令回到本窗口上次看的那一页，首次打开「通用」。服务、命令和齿轮都需要 `settings/describe` 权限。

给内置的页填内容，用页的编号作 `key` 登记插槽 `oa.settings.page`。要加一页，再把它列出来：

```ts ignore-check
export const inject = ['slots', 'settingsPanel']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.settingsPanel.registerPage({
    id: 'example.browser', group: 'components', look: { icon: 'g-globe' }, label: () => t('settings.title'),
  }), 'browser: settings page')
  ctx.slots.inject('oa.settings.page', () => ctx.slots.register({ name: 'oa.settings.page', key: 'example.browser' }, BrowserSettings))
}
```

- 页归一个组（`group`），或归组下面的某一页（`parent`）。插件的页放进 `components`。
- 组件用 `./client/parts` 里的共用件来搭，样式只写在它们的样式表里。`SettingsGroup` 是一张卡，里面放 `SettingsRow`；只靠卡分不清时才写标题。不是这种卡的内容，上面用 `SettingsHeading`；长列表用 `SettingsSearch` 找；刚做完的事用 `SettingsDone` 说一声，能撤销的用 `SettingsUndo`。
- 行的 `columns` 定右边多宽：`control` 放一个控件，`wide` 放链接或一句话加按钮，`own` 按内容宽。按内容宽的行，`note` 出现或消失时行高不变。`onOpen` 让整行通往下一层；跟默认不一样时给 `restore`，用来恢复默认。`picture` 放在名字前面。
- 行的右边放 `SettingsSelect`、`SettingsSwitch`、`SettingsNumber`、`SettingsButton`，只读的值用 `SettingsValue`。`SettingsTextButton` 是一行字里的文字按钮，`SettingsLink` 是网页链接。
- 行有 `anchor` 时，`open(pageId, anchor)` 会滚到这一行并亮一下。`describeRows(pageId, rows)` 告诉搜索这一页有哪些行；靠某一行搜到的页，打开时停在那一行。
- 跟着外观走的组件用 Factory `oa.settings.inherited` 画自己的行：`renderFactorySlot('oa.settings.inherited', { id, rows: [{ item: 'codeFontSize', name }] })`。跟随、单独设、恢复跟随、没存上、后台断开都在里面；`id` 是在 `ctx.appearance` 登记的编号。Factory `oa.settings.font` 是一行挑字体。
- `SettingsNotice` 放在卡的上面，`SettingsFailure` 放在没存上的那张卡下面，`SettingsQuestion` 在整个面板上问一句，除了两个答案，还能有第三个放弃什么的答案。
- 要填东西的页，把 `SettingsField` 放在 `SettingsFields` 里，用 `SettingsFoot` 画面板底部保存的那一行。
- 组件收到 `hostId`（正在看哪台主机的设置）和 `close`。
- 插槽 `oa.settings.host` 在“主机”组标题那一行的右边，写明正在看哪台主机。它的 `showHost(hostId)` 让面板换看另一台，窗口开着时一直有效。由 `@openatelier/settings-host` 填。
- `opensFirstChild` 标明这一页自己没有内容。`isUnlisted` 让归在别的页下面的一页不进左栏：由上一级的页用 `open` 打开，搜索也找得到。
- 页的 `look` 是图标表里的一个图标，或 `{ plugin }`，用那个插件声明的图标和颜色。
- `markPage(pageId, label, count)` 在这一页有新东西时给它和齿轮加一个点；给了 `count` 就在这一页旁边写个数，出了错的是红的。
- `SettingsTabs` 在几面之间切换，卡片里用小号的（`isSmall`）。`SettingsNotice` 给了 `percent`，说的就是正在做的事。
- `isOpen` 告诉页面设置开没开着；只在设置开着时留着的东西，靠它知道什么时候清掉。
- 列着一堆东西供挑选的页，用 `SettingsBar`、`SettingsChips`、`SettingsFinder`、`SettingsTile` 和卡片上的那几种按钮搭；`SettingsDialog` 是盖在设置上面的弹框；`useListLimit` 加 `SettingsListEnd` 让长列表随着滚动一点点画。
- `isTab` 标明这一页由上一级画成自己的一个页签，顶上的路径写到上一级为止。
- `hold(ask)` 把正在看的页留住，直到调用它返回的函数：谁要离开这一页，就带着“怎么离开”调用 `ask`，改过的表单可以先问一句。
- `oa.settings.extra` 按页登记，放别的插件加在这一页自己的内容下面的卡片；对同一页再调用 `describeRows`，搜索就能找到它们。
- `oa.settings.foot` 按页登记，是页面底下一行，不跟着页面滚动。

<a id="understand-the-implementation"></a>
## 理解实现

`SettingsModel` 管着有哪些页、正在看哪一页、哪些行收着、在搜什么，对外只给一份视图，面板照着画。内置的页跟插件的页用同一个办法登记（`pages.ts`）。没人填的页是空白的。收着的行记在这个浏览器的存储里。

会话列表就绪后，如果命令没有目标或目标是空白会话，本包按顺序展示 `settings.onboarding` 中的引导步骤；设置已经开着时不关它，等关上再开始。各步骤自行决定何时显示和完成，要打开某一页时用 DSH 的分区编号。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 内置的页除了“通用”“通知”“画布设计”“外观”“快捷键”“关于”“概览”和“模型与 CLI”（由 `@openatelier/settings-general`、`@openatelier/notices`、`@openatelier/canvas`、`@openatelier/settings-appearance`、`@openatelier/settings-shortcuts`、`@openatelier/settings-about`、`@openatelier/settings-host`、`@openatelier/settings-models` 填）以及 `@openatelier/plugin-market`、`@openatelier/agent-market` 填的几页，都还是空白；“对话”和“终端”只有跟着外观走的那几行。登记在 `settings.section` 的编辑器仍然加载，但在对应的页接手之前没有入口。
- 这台电脑的字体由 Chromium 的 Local Font Access 列出。浏览器要先问用户，地址既不是 `https` 也不是本机时会拒绝；名字仍然可以直接写。
- 窗口窄于 900 像素时，树只剩页的图标，子页要放宽窗口才能打开。
- 正在看哪一页、哪台主机只保留到权限撤销或插件卸载。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
