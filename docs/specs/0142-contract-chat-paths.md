# 0142 对话里的路径怎么缩短：公共的写法，渲染器拿得到主目录

> **状态：** 已完成
> **分支：** `feat/contract-chat-paths`

## 背景

对话里到处是路径：工具调用读了哪个文件、改动列表、报错的调用栈、选目录时的候选。全写完整路径太长，主要的信息（文件名、目录里的位置）被挤到后面。几处已经各自在缩：

| 在哪                                                         | 怎么缩                 |
| ------------------------------------------------------------ | ---------------------- |
| `plugins/chat-renderers` 工具调用的标题（`shortPath`）       | 对话目录里的写相对路径 |
| `plugins/chat-renderers` 调用栈的一帧（`frameOf`）           | 对话目录里的写相对路径 |
| `plugins/chat` 改动列表（`fileDiffsOf`）                     | 对话目录里的写相对路径 |
| `plugins/chat` 选目录的候选（`place-groups` 的 `shortPath`） | 主目录下的写 `~/…`     |

一个意思四份写法，边界各不相同（末尾的分隔符、名字开头一样的兄弟目录、根目录），同一个路径在两处可能写得不一样。渲染器还拿不到主目录：`ChatSessionInfo` 里只有对话目录 `cwd`，主目录只在 agent对话框自己的模型里。

这一份在 `sdk` 里放一份公共的写法，并把主目录交给渲染器。四处旧写法由两个插件各自换（渲染器在需求 0140，agent对话框在需求 0137），这一份不动它们。

## 用户场景

1. 对话跑在 `~/work/proj` 里，agent 读了 `~/work/proj/src/a.ts`：渲染器写成 `src/a.ts`，悬停看到完整路径。
2. agent 读了对话目录外、主目录下的 `~/notes/todo.md`：写成 `~/notes/todo.md`。
3. 读了别处的 `/etc/hosts`：原样写。
4. 对话目录是根目录 `/`（或 Windows 的 `C:\`）：`/etc/hosts` 照样原样写，不写成看着像相对路径的 `etc/hosts`。
5. host 是 Windows：`D:\data\tester\proj\src\a.ts` 写成 `src\a.ts`，分隔符跟原来一样。

## 验收标准

- [x] `sdk` 的 `ChatSessionInfo` 多一项必填的 `homePath: string | null`：对话所在 host 的主目录，还没取到时为 `null`。agent对话框交给渲染器和输入区控件的 session 里带着它。
- [x] `sdk` 导出 `shortPathOf(path, { cwd, homePath })`，只返回短的写法，完整路径由调用方自己留着：
  - 在对话目录里写相对路径，就是对话目录本身写 `.`；
  - 不在对话目录里、在主目录下写 `~` 加后面那段，就是主目录本身写 `~`；
  - 别处的、本来就是相对路径的原样；
  - `homePath` 为 `null` 时只按对话目录缩，两个都是 `null` 时原样；
  - 目录或路径末尾带分隔符也认；
  - 名字开头一样的兄弟目录不算在里面（`/a/proj2` 不在 `/a/proj` 里）；
  - 根目录不拿来缩；
  - `/` 和 `\` 都认，缩短后保留原来的分隔符。
- [x] `PathBases`（`{ cwd, homePath }`）跟 `ChatSessionInfo` 结构上对得上，渲染器能把拿到的 session 直接传进去。
- [x] 构造 `ChatSessionInfo` 的测试都补上 `homePath`；插件和公共包的行为不变。

## 设计

动到 `sdk` 的导出，按[协议变更](../development.md#协议变更)走：受影响的只有构造 `ChatSessionInfo` 的地方，在这一个分支里一起改。

### 接口

```ts
/** 渲染器和输入区控件能看到的对话信息，只读。 */
export interface ChatSessionInfo {
  // …原有的 hostId、agentId、cli、model、cwd、isDraft
  /** 对话所在 host 的主目录，路径缩成 `~/…` 时用（`shortPathOf`）；还没取到时为 `null`。 */
  readonly homePath: string | null;
}

/** 缩短路径时对照的两个目录：对话目录、这台 host 的主目录；不知道时为 `null`。 */
export interface PathBases {
  readonly cwd: string | null;
  readonly homePath: string | null;
}

/** 路径在对话里的写法：对话目录里写相对路径，主目录下写 `~/…`，别处原样。 */
export function shortPathOf(path: string, bases: PathBases): string;
```

- `homePath` 由 agent对话框给：它从文件服务 `places` 的 `known.home` 取主目录（协议写明 `~` 用 `known`；左栏的个人收藏在 Mac 上照访达侧栏来，侧栏可以不勾主目录，不能从那里找），`sessionInfoOf` 多交出这一项。取不到时是 `null`，路径只是写得长一点，不影响用。
- `shortPathOf` 放在 `sdk`：两个插件都要用，插件之间不能互相引用，只能放在它们都依赖的 `sdk`；它是纯字符串规则，不碰平台，四个端都能跑。
- 先认对话目录、再认主目录：对话目录一般在主目录下面，先认主目录的话，对话目录里的文件都会写成长长的 `~/…`。
- 根目录判法：去掉末尾的分隔符以后一个分隔符都不剩的（`/`、`C:\`）。拿根目录缩，所有绝对路径都会写成看着像相对路径的样子。
- 只按字符串认：不认大小写、不解析 `..`、不跟符号链接，中间连着几个分隔符、`/` 和 `\` 混着用的不先规整，这些都是认不出来、原样写；路径是 agent 和文件服务报来的原样，缩短只是显示上的事。`\` 在哪台 host 上都当分隔符，Mac 上名字里带 `\` 的（很少见）会被拆开、可能缩错，函数注释里写明了。
- **插件接口级别这次不加一**：新加的导出和字段照 `plugin-api.ts` 的规矩本该把 `PLUGIN_API_LEVEL` 加一，可 0110 以后追加的导出都没加，现在还是 1。定下来：第一次合到 beta 之前冻结在 1、追加也不加——那之前没有按级别装的外置插件，加一只会逼着每个出厂插件一起改 `engines.api`，什么也挡不住；合 beta 前把级别定下来，从那以后照规矩加。写进了 `plugin-api.ts` 的注释、需求 0106 和 `docs/development.md`「分支和发布」。

### 考虑过、没选的

- 返回 `{ short, full }`：`full` 就是传进来的 `path`，调用方本来就有。
- 只加 `homePath`、不加公共函数：四份写法照旧各写各的，边界继续不一样。
- `homePath` 写成可选：交给渲染器的数据全是必有、没有就是 `null` 的规矩，可选还得多判一种「没给」。

### 怎么验证

- `packages/sdk/src/short-path.test.ts` 逐条覆盖上面的规则。
- 类型检查：`ChatSessionInfo` 少了 `homePath` 的构造过不了。
- `plugins/chat` 的模型单测：主目录取到以后，`sessionInfoOf` 交出的 session 里就是它；个人收藏里没有主目录时照样取得到。

## 验收记录

| 验收标准                                          | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ChatSessionInfo.homePath`，agent对话框交给渲染器 | `packages/sdk/src/chat-renderers.ts` 的必填字段，少了的构造类型检查不过；`plugins/chat/src/client/models/chat.test.ts`「主目录从文件服务取，路径里写成 ~ 用，也交给渲染器（需求 0142）」：主目录取到以后 `sessionInfoOf` 交出的就是它；「个人收藏里没有主目录（Mac 侧栏可以不勾它）：主目录照样取到、交给渲染器（需求 0142）」：假的文件服务左栏里没有主目录，主目录照样从 `known` 取到                                                                                                                                       |
| `shortPathOf` 的规则                              | `packages/sdk/src/short-path.test.ts`：「对话目录里的写相对路径，就是对话目录时写 .」「不在对话目录、在主目录下的写成 ~/…，就是主目录时写 ~」「别处的原样」「主目录还不知道时只缩对话目录；两个都不知道时原样」「目录或路径末尾带分隔符也认」「名字开头一样的兄弟目录不算在里面」「根目录不拿来缩…」「Windows 的路径：反斜杠也认，缩短后保留原来的分隔符」「本来就是相对路径的原样」「空串、已经写成 ~ 的原样」                                                                                                               |
| session 能直接传                                  | `short-path.test.ts`「渲染器拿到的 session 能直接传」：一个 `ChatSessionInfo` 原样传给 `shortPathOf`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 构造的测试补上 `homePath`，行为不变               | `packages/ui/src/chat-slots.test.tsx`、`packages/client-core/src/registries/chat-renderer-registry.test.ts`、`packages/workbench/src/chat/raw-chat-item.test.tsx`、`tests/fixtures/plugins/test-cards/src/client/renderers.test.tsx` 补 `null`，`plugins/chat-renderers/src/client/renderer-testing.tsx` 补 `/data/tester`；分支上 `pnpm check:quick` 全量（含全部单测）通过；Chromium 端到端 `plugins/chat/e2e`、`tests/e2e/conversation-tree`、`tests/e2e/canvas-shell/plugins.spec.ts`、`tests/e2e/web-entry.spec.ts` 通过 |
