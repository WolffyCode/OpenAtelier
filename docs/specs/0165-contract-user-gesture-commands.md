# 0165 要用户手势的命令不进队列

> **状态：** 已完成
> **分支：** `feat/contract-user-gesture-commands`

## 背景

同一个模型实例的命令按顺序一条一条跑（技术方案第 9.3 节第 4 条）：`client-core` 的模型实例每次 `dispatch` 都接在上一条后面（`queueTail.then(…)`），哪怕前面什么都没有，也要隔一个微任务才开始。

拷贝写系统剪贴板要赶在用户这一次点击、按键还算数时：Safari 里，页面前面排着一条跑了 5 秒以上的命令时，轮到拷贝命令，点击带来的用户激活已经过期，写不进剪贴板。agent对话树、agent对话框、目录树、文件选择器的拷贝都是这样。

技术方案第 9.4 节给命令留了 `userGestureOnly`（只接受窗口里真实用户操作触发的调用），`sdk` 的命令声明一直没有这个字段（`docs/plugins.md`、0123、0124 都记着「尚未实现」）。这份把它加上，先做它要的另一半：当场执行，不排队。

## 用户场景

1. 用户在 agent对话框里点了某个要等后台好几秒的操作，紧接着点一轮回复底下的「拷贝」：在 Safari 里也当场写进剪贴板，不等前面那条跑完。
2. 插件作者写一条拷贝命令：声明里写 `userGestureOnly: true`，实现里在第一个 `await` 之前调 `ctx.clipboard.writeText`。

## 验收标准

- [x] `sdk` 的命令声明 `CommandSpec` 多一个可选的 `userGestureOnly: true`；`ModelHandle.dispatch` 的说明写明它当场执行、不排队。
- [x] `client-core` 的模型实例收到标了它的命令，在 `dispatch` 里同步执行到命令的第一个 `await`，不排在前面没跑完的命令后面；它不进队列，后面的普通命令照旧排队、不等它；只读时照样按风险拦。
- [x] 写系统剪贴板的命令都标上：agent对话框 `copyText`、agent对话树 `copyText`、目录树 `copyPaths`、文件选择器 `copyPath`、示例插件 `copyCount`。
- [x] 真实页面上，前面占着一条没跑完的命令时点「拷贝计数」，Chromium 和 WebKit 里都在这次点击的任务里写进剪贴板；改之前这条用例挂。
- [x] `docs/plugins.md` 剪贴板一节写明怎么标、为什么；`sdk` 的 `Clipboard.writeText` 说明跟着改。

## 设计

**要解决的问题：** 命令队列让要用户手势的命令晚于用户操作执行，浏览器的用户激活可能已经过期。

**接口：**

```ts
interface CommandSpec<Input, Output> {
  readonly input: Input;
  readonly output: Output;
  readonly describe: string;
  readonly visibility: Visibility;
  readonly risk: Risk;
  /** 要用户这一次操作才做得成的命令：模型实例收到就当场执行，不排队（需求 0165）。 */
  readonly userGestureOnly?: true;
}
```

`client-core` 的 `RunningModel.dispatch`：命令声明了 `userGestureOnly` 就直接调 `runCommand`（销毁、命令不存在、只读、输入校验照旧），不接到 `queueTail` 后面，也不改 `queueTail`。

**为什么这样定：**

- 名字和含义跟技术方案第 9.4 节对上：同一个标记，现在管「当场执行」，以后有了调用者身份再管「只接受窗口里真实的用户操作」。浏览器本来就只让用户手势里的调用写剪贴板，两件事说的是同一类命令。
- 类型写成 `true` 而不是 `boolean`：没标就是不要，不留 `false` 这种跟不写一样的写法。
- 只改模型实例这一处：视图的点击、快捷键（`ui` 的 `useShortcuts` 和外壳的页签菜单）都是在事件处理里同步调 `dispatch`，剪贴板服务也在第一个 `await` 之前调浏览器的 `writeText`，链路上没有别的等待。

**它跳过了队列，读到的状态对不对：** 读的是此刻的状态。前面排着的命令还没执行，界面上也还没变（比如前面排着一条「选中」，界面上的选中也还没变），所以拷下来的跟用户眼前看到的一样。标这一项的命令应当短、只做那一件要手势的事；改状态只用来记失败提示，跟别的命令交错时各自 `getState()` 再 `setState()`，不会互相盖掉。

**考虑过但没选的：**

- 整个队列改成「前面没有命令时同步开始」：只救了前面空着的情况，前面真排着几秒的命令（这次要修的）照样过期。
- 视图自己直接调 `navigator.clipboard`：绕过模型，违反「用户的每个操作都是一条模型命令」，`ctx.clipboard`、只读判断、失败提示都得另写一份。
- 现在就按调用者拒掉非用户的调用：还没有调用者身份（MCP 在 V2、`ctx.models` 没做），只能靠调用方自报，等于没拦；留到有身份时在 host 和窗口两侧一起做（技术方案第 9.4 节）。

**怎么验证：** `client-core` 模型实例的单测（前面有命令没跑完时，`dispatch` 返回之前就执行了；普通命令照旧排队；只读照样拦），示例插件加一条只在测试里用的 `holdQueue`（一直不结束、到卡关掉为止）在真实页面上占住队列，再点「拷贝计数」。

## 按推荐定的

| 问题                                     | 定为                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 分支名                                   | `feat/contract-user-gesture-commands`：改 `sdk` 的公开接口，按协议变更的写法，受影响的插件在同一个分支里一起改                     |
| 插件接口级别                             | 不加：可选字段，旧插件不写照常跑；接口级别第一次合 `beta` 前冻结在 1（`PLUGIN_API_LEVEL` 的注释）                                  |
| `ui` 的 `markdown.tsx` 代码块复制        | 不在这份：它在视图里直接写 `navigator.clipboard`、不经模型，是另一件清尾的事（改成模型命令要先给 `ui` 的代码块一个交回拷贝的出口） |
| 示例插件的 `holdQueue`                   | 加在 `tests/fixtures/plugins/demo-backend`（只在测试构建里装），`internal`、`read`；不在正式插件里加测试用的命令                   |
| 要不要加门禁查「调了剪贴板的命令都标了」 | 先不加：现在 5 处都标了、`docs/plugins.md` 写明了；第一次有人漏标再加进 `check:plugins`                                            |

## 验收记录

| 验收标准         | 怎么验的                                                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sdk` 字段和说明 | `packages/sdk/src/model.ts` 的 `CommandSpec.userGestureOnly`、`ModelHandle.dispatch` 的说明；`pnpm typecheck` 五组都过                                                                                                                                       |
| 模型实例当场执行 | `packages/client-core/src/models/model-instance.test.ts`「要用户手势的命令当场执行（需求 0165）」三条：前面的命令还没跑完时 `dispatch` 返回之前就执行了；普通命令照旧排队；只读时照样按风险拦。把 `model-instance.ts` 换回改之前，前两条挂                   |
| 拷贝命令都标上   | 五处声明里加了 `userGestureOnly: true`；`sdk`、`client-core` 和这五个插件模型的单测 153 个文件 1573 条都过                                                                                                                                                   |
| 真实页面         | `tests/e2e/platform-clipboard.spec.ts`「前面排着一条没跑完的命令时点拷贝计数…（需求 0165）」Chromium、WebKit 都过，断言写入是在这次可信点击的任务里发起的；把 `model-instance.ts` 换回改之前，Chromium 上这条挂（拷贝一直排在 `holdQueue` 后面，剪贴板没写） |
| 文档             | `docs/plugins.md` 剪贴板一节、`packages/sdk/src/clipboard.ts` 的 `writeText` 说明                                                                                                                                                                            |
