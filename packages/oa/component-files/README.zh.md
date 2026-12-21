---
description: "在 OpenAtelier 画布页签里把本机任意目录显示成树，并提供给其他插件调用的目录树服务。"
kind: "package-reference"
---

# @openatelier/component-files

[English](README.md) | 中文

<a id="summary"></a>
## 概述

本私有插件登记 `openatelier.files` 组件种类，提供 `ctx.files`。一个目录树页签显示本机的一个目录：文件夹、文件和搜索。树用的是 DSH 的文件浏览器。在树里可以新建、改名、移动、拷贝和移到废纸篓，每一步都能撤销。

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

在树里改文件：新建文件（⌘N，网页版 ⌥⌘N）和文件夹（⌥⌘N）的名字就在行里写，可以写 `a/b/c.ts`；↩ 改名；⌘X、⌘C、⌘V、⌥⌘V（移动到这里）在整个窗口的目录树之间都能用；「制作副本」在右键菜单里；⌘⌫ 移到废纸篓，不会直接删除。重名时在这棵树上问：保留两者、替换（原来的进废纸篓）、跳过、停止；两边都是文件夹时还能合并，把里面的项目放到一起，再重名的照样问，搬空的原文件夹移到废纸篓。「应用到其余」只管同一类：文件对文件，或者文件夹对文件夹；一个是文件、一个是文件夹时每次都单独问，并写明谁替换谁。名字被占先问再拷，不会先拷一遍。⌘Z 和 ⇧⌘Z 撤销、重做这个页签最近的 50 步，重启后不保留。撤销之前先核对，之后被改动过、换过的东西不动，并说明原因。拷贝超过 0.3 秒显示进度，能停下，停下时不留半个文件。

拖动：在树里和目录树之间拖是移动，按住 ⌥ 是拷贝；指针旁边写着松开会做什么，不行时写原因。停在收起的文件夹上 0.7 秒自动展开，靠近上下边自动滚动，Esc 取消。桌面版里可以从访达拖进来（拷贝）、拖到访达，拷贝的文件也能粘到访达、从访达粘进来；网页版拿不到别的程序的文件在哪里，会说明。剪贴板里只有图片时，⌘V 存成 `截屏 日期 时间.png` 并马上起名。

文件夹右键「颜色」有 7 种，画成行首的竖条和它下面那一层的缩进线，改名、移动时跟着走。「全部展开」或按住 ⌥ 点文件夹，展开里面全部，到 1,000 行停下并说明，Esc 随时停，跳过链接和 `node_modules`。文件右键「打开方式」列出电脑上能打开它的应用。还没选目录的页签列出最近打开的 5 个目录，拖一个文件夹进来就打开它。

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

`src/client/tree-editing.ts` 是一个页签的改动：起名、粘贴时的提问、进度、撤销，一次只做一件。一批项目怎么一个个放进文件夹、重名怎么问、两个文件夹怎么合并在 `src/client/carrying.ts`。它经 `src/client/disk.ts` 调主机半边，`src/client/history.ts` 记下每一步。

拖动时松开会做什么由 `src/client/dragging.ts` 定，画面和事件在 `src/client/view/dropping.tsx`。桌面应用提供的三件事（文件在哪、拖出去、替菜单粘贴）只经 `src/client/host-files.ts`；粘贴听浏览器的 `paste` 事件，不去读系统剪贴板。文件夹颜色和最近打开的目录存在浏览器的本地存储里（`src/client/kept.ts`）。

主机半边是服务 `ctx.fileChanges`（`src/index.ts`），有 `create`、`transfer`、`trash`、`restore`、`contents`、`writePicture`、`offer` 七个远程接口，和只管读的 `workspaceFiles` 分开。分享出去的会话一个都调不到。每个请求给出树的目录和下面的路径：带 `..` 的、经链接出了这个目录的都拒绝；链接只动它自己，不动它指向的东西。

- 不覆盖：放到已有名字上会失败，除非请求说明要替换，被替换的先进废纸篓。
- 拷贝先在目标文件夹的 `.openatelier-copying` 里放齐，再放到位；树不列这个文件夹。上次中断留下的，下次往这里拷贝时清掉。跨磁盘的移动先拷完，再删原来的。
- macOS 上用系统的 `cp` 拷贝，访达的标签和注释都在，能共享数据的磁盘上不多占空间。
- 用户的个人文件夹、其中的 `Library` 和 `.ssh`、应用自己和它的数据，以及装着它们的文件夹，都不能移动或扔掉。按磁盘上的编号比较，换大小写也一样。
- 每次改动都返回一个标记，撤销时带回来：不是同一项、或者之后被改动过，就以 `file-change/changed-since` 停下。废纸篓里的位置只有主机知道，浏览器拿到的是凭据。

配置项 `trashFolder` 用一个文件夹代替系统废纸篓，`clipboardName` 用一块自己命名的剪贴板代替系统剪贴板，都给测试用。在测试运行器里，或者应用数据放在系统临时目录里时，没有配它们就什么都扔不掉、也不碰剪贴板。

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
- 主机信任浏览器给出的目录：窗口里的任何插件都能改这台电脑上受保护文件夹以外的东西。
- 检查路径和动手之间，别的程序把路上的文件夹换成链接，改动会跟着过去；系统没有给 Node 按文件夹句柄操作的办法。
- 在 macOS 以外拷贝，扩展属性不保留；废纸篓也只有 macOS 上能用。
- 拖出去的文件由桌面应用按页面给的路径交给系统，只核对路径存在。
- 前端判断重名不分大小写，在区分大小写的磁盘上，只差大小写的名字也会说已存在。
- 别的电脑上的目录，等卡片能放到那边再说。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
