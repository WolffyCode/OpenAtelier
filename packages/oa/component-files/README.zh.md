---
description: "在 OpenAtelier 画布页签里把本机任意目录显示成树，并提供给其他插件调用的目录树服务。"
kind: "package-reference"
---

# @openatelier/component-files

[English](README.md) | 中文

<a id="summary"></a>
## 概述

本私有插件登记 `openatelier.files` 组件种类，提供 `ctx.files`。一个目录树页签显示本机的一个目录：文件夹、文件和搜索。树用的是 DSH 的文件浏览器。

<a id="table-of-contents"></a>
## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在新卡片或新页签里选「目录树」。打开时是空的，第一行「选择目录…」会打开选目录的窗口。选好以后，第一行是目录名，点它换目录，指着显示完整路径。放大镜打开整个目录的搜索。

一个页签放一个目录，重启后还在，展开的文件夹和位置也还在。两个页签可以放两个目录，复制出来的页签还是同一个目录。文件变了，目录会自己刷新。卡片离开绘制环时，连同里面的树一起销毁，回来时展开的文件夹、位置和搜索都还在。

右键菜单看点在哪里：文件和文件夹上可以打开、在新卡片中打开、拷贝路径、相对路径和文件名、在访达中显示，选中多个时对全部生效；空白处和第一行是这个目录自己的菜单，有查找、全部折叠、刷新、「排序方式」和「显示选项」；显示隐藏文件和紧凑文件夹在「显示选项」里。页签的右键菜单里也有这些。页签在焦点上时，这些项也有快捷键：⌘F 查找，⌥⌘C 和 ⌥⇧⌘C 拷贝路径和相对路径，⌥⌘R（网页版 ⌥⇧⌘R）在访达中显示，⌘O 换目录。一次打开超过 10 个文件会先问。版本控制自己的目录、`.DS_Store` 和 `Thumbs.db` 不列出来。排序和紧凑跟着页签走；显示隐藏文件跟着目录走，放同一个目录的页签一起变。

点文件会经 [`ctx.editor`](../component-editor/README.zh.md) 打开，开在哪张卡由它决定。用空格打开时键盘留在树里。最前面那个文件如果已经列出，它那一行会标出来。没有这个服务时文件置灰，其他照常。

<a id="open-a-file-tree-from-a-plugin"></a>
### 从插件里打开目录树

类型在 `@openatelier/component-files/client/contract`。

```ts ignore-check
const opened = await ctx.files.open({ directory: '/Users/me/project' })
if (opened.status === 'opened') {
  const release = ctx.files.subscribe(opened.tabId, () => {
    console.log(ctx.files.getSnapshot(opened.tabId)?.directory)
  })
  await ctx.files.setDirectory(opened.tabId, '/Users/me/other')
  release()
}
```

- `directory` 是绝对路径。不给时页签是空的。其他写法会被拒绝，原因是 `relative-directory`。目录不存在也会打开，由树说明。
- `cardId` 指定由当前画布上哪张开着的卡来放页签。不给时在焦点卡片旁新开一张卡。画布放不下页签时，返回 `no-card`。
- `setDirectory` 给页签换目录，卡片在不在视野里都行。返回 `changed`，或者以 `relative-directory`、`no-tab`、`not-saved` 拒绝。
- 快照里有 `tabId` 和 `directory`，还没选目录时 `directory` 是 undefined。
- `subscribe` 在快照每次变化之后调用回调，页签出现和消失也算；订阅时不调用。

<a id="understand-the-implementation"></a>
## 理解实现

`src/contract.ts` 定义种类、页签的状态和服务。状态里有目录、和默认不同的显示选项、展开的文件夹（最多 500 个）和滚动位置。`src/client/service.ts` 是服务：读画布对页签的记录，经 `ctx.canvas.setState` 写。`src/client/lifetime.ts` 决定一个页签的树留多久，由画布的 `TabSessions` 给每个页签留一份。`src/client/trees.ts` 把页签的记录和画出来的树合成菜单要用的样子，`src/client/menu.ts` 列出各处的菜单项，`src/client/commands.ts` 里的快捷键跑的是同样这些项。

`src/client/view/FilesTab.tsx` 画第一行，再交给 `@deepseek-ai/dsh-client-ui-sidebar-files` 的 `files.browser` 工厂；列目录、监听、搜索和画树都由它做。选目录用的是 `directory.browser` 工厂，对话树的「添加项目」也用它。`ctx.editor` 来了就用，走了就放开。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 快照不说明目录能不能列出来，这由树来显示。
- 搜索和选中的行在应用重启后不保留。
- 在别处打开的文件，只在它那一行已经列出时标出来，不会为了找它去展开文件夹。
- 不能在树里新建、改名、移动或删除。
- 别的电脑上的目录，等卡片能放到那边再说。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
