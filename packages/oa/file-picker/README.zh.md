---
description: "OpenAtelier 选文件和文件夹的唯一弹窗：ctx.filePicker。"
kind: "package-reference"
---

# @openatelier/file-picker

[English](README.md) | 中文

## 概述

这个私有插件提供 `ctx.filePicker`。`pick(options)` 打开应用自己的弹窗，显示 Host 所在电脑上的文件，浏览器里和桌面版一样，回答是绝对路径。应用里每一处要文件或文件夹的地方都问它；不打开系统对话框，也不用文件输入框。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

插件是自己加载的，所以把这个服务当作可选，只在它存在时提供入口：

```ts client
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@openatelier/file-picker/client/contract'

export function apply(ctx: Context): void {
  ctx.inject(['filePicker'], (scope) => {
    void scope.filePicker.pick({ mode: 'directory', title: 'Choose a folder', confirmLabel: 'Open', rememberKey: 'example' })
      .then((picked) => { if (picked !== undefined) console.info(picked.paths) })
  })
}
```

`mode` 是 `directory`（一个文件夹）、`file` 或 `files`。`title`、`subtitle` 和 `confirmLabel` 是调用方的话，由调用方翻译好。弹窗从上次用同一个 `rememberKey` 确认的地方开始，没有就从 `startPath`，再没有就从主目录。`filters` 给出文件类型，“所有文件”总在。`disabled` 列出不能选的条目，每个名字后面带一句短的原因。回答里有路径；选的是文件时还有 `files`，每一个用 `size()` 说有多大、用 `read()` 给出内容（跟着链接走到真正的文件），所以调用方可以先查限制再读。用户取消、可选的 signal 中止、另一次调用顶替了弹窗时，回答都是 undefined。类型在 `./client/contract`。

`component-files` 不能在自己的 `inject` 里等这个服务：选择器要用 `component-files` 挂载的 Host 那一半。

<a id="understand-the-implementation"></a>
## 理解实现

`Picker`（`src/client/model/picker.ts`）是一个打开的弹窗，不含画法：`state` 是要画的全部内容，每个命令是一个方法。`PickerDialog` 画出这个状态，只画看得见的行和格子（`model/drawn-range.ts`），所以文件夹多大都没关系。`FilePicking` 同一时间只开一个。

列表一页一页来自 `workspaceFiles.list`，改动（新建文件夹、改名、复制、移动、移到废纸篓）来自 `fileChanges`。本包的 Host 那一半 `ctx.filePlaces` 给出其余的：Mac 上访达的个人收藏、磁盘和标签，其他系统上的常用文件夹；带某个标签的条目；主目录里按名字找到的文件夹；应用读不了哪些条目；选中的路径通向哪个文件。它的端点只属于主人：共享会话的读者会被拒绝。

弹窗用 `ctx.shortcuts.registerModalKeys` 登记自己的按键，所以打开时先于应用的命令。按键照访达，只有新建文件夹是 ⌥⌘N，因为 ⇧⌘N 归浏览器。Esc 一次退一步：正在写的名字、搜索、选中的多个条目，最后才是弹窗。

`localStorage` 在 `openatelier.file-picker.*` 下保存文件夹的显示方式、每个 `rememberKey` 上次的文件夹和最近选过的五个文件夹。在弹窗里剪切或复制的条目留在这个窗口里；只有“拷贝路径”会写电脑的剪贴板。

<a id="model-experience"></a>
## 模型体验

无，本包只改变浏览器里的显示。

#### 对 KV Cache 的影响

提示词内容和缓存键不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 只能从窗口所连的 Host 上选；`hostId` 写的就是它，写别的会被拒绝。
- `localStorage` 里的内容属于一个浏览器；桌面版和浏览器各记各的。
- 按名字找别处的文件夹只在主目录里找，最多九层深。

<a id="dev-note"></a>
### 开发备注

本包是私有包，不发布。
