---
description: "在 OpenAtelier 画布页签里查看本机文件，并提供给其他插件调用的文件服务。"
kind: "package-reference"
---

# @openatelier/component-editor

[English](README.md) | 中文

<a id="summary"></a>
## 概述

本私有插件登记 `openatelier.editor` 组件种类，提供 `ctx.editor`。一个文件页签显示本机的一个文件：代码、Markdown、图片、PDF、HTML、Office 文档、表格和纯文本。画面用的是 DSH 的文件预览。文件页签来自 `ctx.editor.open` 和对话里的文件链接；宫格、菜单和「+」里都没有这个种类。

<a id="table-of-contents"></a>
## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在目录树里点一个文件，或者在其他调用这个服务的地方打开。文件进最近用过的那张文件卡，成为它的新页签；当前画布上没有文件卡时，在焦点卡片旁新开一张。当前画布上已经开着的文件，会直接跳过去。

页签跟着文件走：在别处改了，画面跟着更新；文件没了，页签会说明。页签记着路径，重启后还是同一个文件。卡片离开绘制环时，连同里面的预览一起销毁，回来时还在原来读到的位置。

<a id="open-a-file-from-a-plugin"></a>
### 从插件里打开文件

类型在 `@openatelier/component-editor/client/contract`。没有文件组件也能工作的插件，用 `ctx.get('editor')` 取服务。

```ts ignore-check
const opened = await ctx.editor.open({ path: '/Users/me/project/src/main.ts', line: 42 })
if (opened.status !== 'rejected') {
  const release = ctx.editor.subscribe(opened.tabId, () => {
    const file = ctx.editor.getSnapshot(opened.tabId)
    console.log(file?.title, file?.status, file?.failure?.reason)
  })
  // …
  release()
}
```

- `path` 是文件的绝对路径。多余的分隔符、`.` 和 `..` 会先规整，所以一条路径的两种写法算同一个文件。不是绝对路径的会被拒绝，原因是 `relative-path`。文件不存在也会打开，由页签说明。
- `line` 从 1 数起，已经开着的文件会跳到那一行。不是从 1 起的整数会被拒绝，原因是 `invalid-line`。
- `cardId` 指定由当前画布上哪张开着的卡来放还没打开的文件。画布放不下页签时，返回 `no-card`。
- `inNewCard` 让还没打开的文件在焦点卡片旁新开一张卡。同时给了 `cardId` 时听 `cardId` 的。
- `goTo(tabId, line)` 让一个已经在的文件页签跳到某一行，从 1 数起。页签由画布放好、不经过 `open` 时用它；页签不在或行号不对时什么都不做。
- 对话里的 `openatelier.chat/code`、`openatelier.chat/document` 和 `openatelier.chat/image` 链接由文件页签接收，地址里要是绝对路径。
- 结果的 `status`：新开页签是 `opened`，文件已经开着是 `revealed`。
- 快照里有 `tabId`、`path`、`title`、`type`、`status`（`loading`、`ready` 或 `failed`），失败时还有 `failure`，它的 `reason` 是 `missing`、`not-a-file` 或 `unavailable`。
- `subscribe` 在快照每次变化之后调用回调，页签出现和消失也算；订阅时不调用。
- `current` 是最近用过的文件卡里正显示的文件。目录树靠它标出选中的那一行。

文件以后每多一样能力（先是保存），都是服务上新加的方法，现在调用方用到的不变。

<a id="understand-the-implementation"></a>
## 理解实现

`src/contract.ts` 定义种类、文件页签的状态和服务。`src/client/service.ts` 是服务。`src/client/file-cards.ts` 按使用先后给文件卡排序。`src/client/sessions.ts` 是一个页签的模型：盯着文件，记着要去的行，并持有预览用来保存阅读位置的生命期。画布的 `TabSessions` 给每个页签留一份，页签在它就在，不管画没画出来。

`src/client/view/` 画 `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` 的 `document.preview` 工厂，并回答它关于页签的问题。画布上的文件不属于哪个对话：地址里的归属写主目录，路径是绝对路径。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 文件只能看，不能改。
- 不解析符号链接：文件和指向它的链接会开出两个页签。
- 别的电脑上的文件，等卡片能放到那边再说。
- 要去的行和阅读位置在应用重启后不保留。
- 对话里的路径还不能在这里打开。`@openatelier/dsh-open-bridge` 没动。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
