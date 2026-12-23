---
description: "在 OpenAtelier 画布页签里开交互式 shell 终端，并提供给其他插件调用的终端服务。"
kind: "package-reference"
---

# @openatelier/component-terminal

[English](README.md) | 中文

<a id="summary"></a>
## 概述

本私有插件登记 `openatelier.terminal` 组件种类，提供 `ctx.terminal`。一个终端页签在它的卡片里显示一个交互式 shell。shell 跑在宿主的终端控制器里，跟 DSH 右侧栏的终端一样。宫格、页签自己的「新建终端」和其他所有调用方，都经过同一个服务开终端。

<a id="table-of-contents"></a>
## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在新卡片或新页签里选「终端」。shell 在用户的主目录里启动，键盘随即就在终端里。输入、粘贴、滚动跟任何终端一样；输入法提交跟 DSH 终端里一致。

关一个进程还在跑的页签时会先问，跟画布关任何没做完的东西之前一样。进程随页签结束；关卡片会结束卡里每个终端的进程。卡片的页签记录留着：重新打开后，每个终端页签写着「终端已关闭。」并提供「新建终端」，在页签原来打开终端的目录里开一个新 shell。应用重启过之后，页签写着「此终端已不存在，请新建终端。」，因为 shell 活不过应用。

卡片离开绘制环时被销毁，里面终端的屏幕也一起销毁。shell 继续跑，卡片回来时重新接上屏幕。屏幕回到视野里，既不拿键盘，也不改画布的焦点。

<a id="open-a-terminal-from-a-plugin"></a>
### 从插件里开终端

终端只有一个来处：`ctx.terminal`。本包自己就是完整的：要用终端的插件调用这个服务，不必读本包的其他东西。类型在 `@openatelier/component-terminal/client/contract`。

```ts ignore-check
const opened = await ctx.terminal.open({ cwd: '/Users/me/project', command: 'npm run dev' })
if (opened.status === 'opened') {
  const { id } = opened
  // Follow first and read inside the listener, so that no change is missed.
  const release = ctx.terminal.subscribe(id, () => {
    const { title, cwd, isRunning } = ctx.terminal.getSnapshot(id)
    console.log(title, cwd, isRunning)
  })
  // …
  release()
  // Ends the process and closes the tab; answers `ended` or `failed`.
  await ctx.terminal.close(id)
}
```

- `cwd` 是绝对目录。不给时 shell 在用户的主目录里启动。不是绝对路径的会被拒绝，原因是 `relative-directory`。
- `shell` 是可执行文件的路径，或已装 shell 的名字（如 `bash`）。不给时启动用户的登录 shell。没装的 shell 会被拒绝，原因是 `shell-unavailable`。
- `command` 在 shell 一起来时就执行，跟用户敲了它再按回车一样。
- `prefill` 是一行命令，留在 shell 的第一个提示符后面，由用户自己按回车。宿主等到 shell 真的开始读键盘才写进去，所以它不会回答启动脚本的提问，长命令也不会丢。10 秒内没等到提示符就不写，页签上方说明并提供「复制命令」；zsh 和 bash 4.4 以上能认出提示符，其他 shell 都走复制。跟 `command` 一起给、有好几行，或者带控制字符、看不见的字符时会被拒绝，原因是 `invalid-prefill`；`ctx.terminal.canPrefill(text)` 可以事先问。
- `ctx.terminal.insertPaths(id, paths)` 把路径写到开着的终端的提示符后面，接在已经敲的字后面，每个路径按 zsh、bash、fish 都认的写法加引号，不回车。返回 `inserted`；正在运行程序，或者 shell 不报告提示符时返回 `not-at-prompt`；路径里有换行这类提示符放不下的字符时返回 `unwritable-path`。
- `from` 是发起的页签，比如一个对话。终端按那个页签对命令的联动规则落位，这时不看 `cardId`。
- `cardId` 指定在哪张卡的新页签里显示终端，这张卡要在当前显示的画布上。不给时在焦点卡片旁新开一张卡。画布放不下页签时，返回 `no-card`。
- `open` 在页签落位时就返回，这时终端可能还是 `starting`。被拒绝时什么都没启动，也没加页签；`message` 用窗口的语言写明原因，可以直接给用户看。
- 对话里的 `openatelier.chat/terminal` 链接带着终端的身份和宿主存它的键，由终端页签接收。
- 快照里有 `id`、`title`、`cwd`、`status`、`isRunning`、`exitCode`，终端用不了时还有 `error`。`cwd` 是打开终端时的目录，不跟随 `cd`。
- `subscribe` 在快照每次变化之后调用回调，订阅时不调用。

终端以后每多一样能力，都是服务上新加的方法，现在调用方用到的不变。

<a id="understand-the-implementation"></a>
## 理解实现

`src/client/contract.ts` 定义种类、终端页签的状态和服务。页签状态存终端的身份和宿主存它的键，键就是打开它的目录。`src/client/sessions.ts` 在宿主的终端模型（`ctx.webTerminals`）里找到每个终端，从上面读快照，并持有它的进程。`src/client/tabs.ts` 启动每个终端、放页签，并让终端跟上当前显示的画布：页签没了、卡片或画布关了的终端会被结束。`src/client/view/` 画页签：状态行和 xterm.js 屏幕，屏幕是从 DSH 侧栏终端搬过来的。

只有画布向页签要键盘时，或页签自己的「新建终端」开了终端时，键盘才进屏幕。画布在用户新建、选中或定位到页签时要键盘；只是重新出现在视野里的屏幕不动键盘。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 快照的 `cwd` 一直是打开终端的目录，不报 shell 后来去了哪里；要跟随的话是另加一个字段，不改现有的。
- 终端只能开在这台电脑的卡片里。别的电脑的卡片上做的页签会被拒绝，等终端能在那边跑再说。
- 对话里的「在这里开个终端」会调用 `ctx.terminal.open`，还没接。`@openatelier/dsh-open-bridge` 没动。
- 这个种类没有设置、跟其他组件的关联、自己的快捷键，也没有 Agent 终端。DSH 右侧栏的终端包连同它自己那套屏幕文件留在仓库里，等没有东西显示它时再删。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
