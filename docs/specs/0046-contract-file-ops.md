# 0046 文件操作：新建文件、改名和移动、拷贝、移到废纸篓、删除、在访达中显示

> **状态：** 已完成
> **分支：** `feat/contract-file-ops`

## 背景

维护者要文件选择器照访达做右键菜单：新建文件夹和常用的文件（txt、md、js……）、重命名、剪切、拷贝、粘贴、制作副本、移到废纸篓、立即删除。现在文件服务 `fs` 只会读（`list`、`stat`、`places`、`suggest`、`watchDir`）和建文件夹（`mkdir`），这些操作后台一条都做不了。

这一份只补后台和契约：`fs` 多六个方法（五个改盘上的东西，一个在文件管理器里显示），host 实现，测试用的假文件服务跟上。界面（右键菜单、剪贴板、改名框、确认框、快捷键）是下一份需求。以后第二版的目录树也用这一套，所以按通用的文件操作定，不按选择器的界面定。

## 用户场景

1. 用户在某个目录里新建一个 `笔记.md`：目录里多了一个空文件；已经有同名的就告诉他重名，不盖掉原来的。
2. 用户把 `草稿.md` 改名成 `定稿.md`：还在原来的目录里，名字换了。
3. 用户把一个文件夹拷贝到另一个目录：那边多了一份一样的，里面的东西都在；那边已经有同名的，就告诉界面重名，由用户选「保留两者」（新的叫 `名字 2`）或者「替换」。
4. 用户把一个文件剪切、粘贴到另一个目录：原来的地方没有了，新的地方有了。
5. 用户把一个文件移到废纸篓：目录里没有了，在访达的废纸篓里能看到它，「放回原处」能把它放回去。
6. 用户选「立即删除」：这一项直接没了，不进废纸篓。
7. 后台就在这台电脑上时，用户选「在访达中显示」：访达打开它所在的目录、选中它。

## 验收标准

### 契约

- [x] `fs.createFile({ parent, name })`：在 `parent` 下建一个空文件，返回这一项。同名已存在回 `CONFLICT`，不动原来的；名字不合法回 `INVALID_INPUT`；`parent` 不存在或不是目录回 `NOT_FOUND`。
- [x] `fs.move({ source, parent, name, onConflict? })`：把 `source` 挪成 `parent` 下叫 `name` 的一项，返回挪过去以后的这一项；`parent` 就是它原来的目录时就是改名。
- [x] `fs.copy({ source, parent, name, onConflict? })`：把 `source` 拷成 `parent` 下叫 `name` 的一项（文件夹连里面的一起），返回新的这一项；原来的不动。
- [x] `move`、`copy` 的目标已经有同名的：`onConflict` 是 `fail`（不给时的默认）回 `CONFLICT`、两边都不动；`keepBoth` 换一个没人用的名字（`名字 2`、`名字 3`……，文件加在扩展名前面：`a 2.txt`）；`replace` 先去掉原来那一项再放过去。
- [x] `move`、`copy`：`source` 不存在回 `NOT_FOUND`；把一个文件夹挪进、拷进它自己或者它里面回 `INVALID_INPUT`；`move` 的目标就是它自己（没换地方也没换名字）什么都不做、照常返回；用 `replace` 盖掉它自己回 `INVALID_INPUT`。
- [x] `fs.trash({ path })`：移到这台电脑的废纸篓。Mac 上移过去以后在访达里能「放回原处」。
- [x] `fs.remove({ path })`：直接删掉，文件夹连里面的一起，不进废纸篓。
- [x] `trash`、`remove`、`move` 不动这几样，回 `INVALID_INPUT`：盘的根目录、用户的主目录、host 自己的数据目录。不存在回 `NOT_FOUND`。
- [x] 五个方法没权限时都回 `PERMISSION_DENIED`；`createFile`、`move`、`copy` 是 `privileged`，`trash`、`remove` 是 `destructive`。
- [x] 订了 `watchDir` 的目录，这些操作造成的增删改照常推送。
- [x] `fs.reveal({ path })`：在 host 那台电脑的文件管理器里显示这一项（Mac 上是访达：打开它所在的目录并选中它）。不存在回 `NOT_FOUND`；风险等级是 `safe`。界面只在 host 就是本机时用它。

### 测试用的假文件服务

- [x] `@openatelier/testkit` 的假文件服务也答这六个方法，规则跟上面一样（重名、三种 `onConflict`、不合法的名字、挪进自己里面），改的是它内存里的目录树；`trash` 把这一项记进「废纸篓里有什么」、`reveal` 记下要显示哪一项，测试能查。

### 测试

- [x] host 这边在真实的临时目录上逐条验：建出来的文件真的在盘上、拷贝的文件夹里面的东西都在、挪走以后原处没有了、`keepBoth` 起的名字、`replace` 以后只剩新的、删掉以后盘上没有了。
- [x] 经真实的 host 进程收发协议帧各走一遍；Mac 上 `trash` 真的移进废纸篓（测试在临时目录里建文件、移进去，再从废纸篓里清掉自己放进去的那一项）。
- [x] `pnpm check:merge` 通过。

## 已定的默认

按推荐定的，维护者有不同意见直接改：

- **一次操作一项**：多选时界面一项一项调，每一项的重名各自处理。
- **「保留两者」的名字由 host 起**（`名字 2`）：界面拿到的目录可能只是一页，自己挑名字会撞上没读到的那些。访达「制作副本」的 `名字 副本` 是界面给的名字（它知道用哪种语言），再撞了也照这条规则往后排（`名字 副本 2`）。
- **在文件管理器里显示这次也只有 Mac**（`open -R`）：Windows、Linux 的 host 上 `reveal` 回 `UNAVAILABLE`。测试不真的跑这条命令（会在这台电脑上弹出访达窗口），只核对命令怎么拼。
- **移到废纸篓这次只有 Mac**：用系统自带的接口（`NSFileManager` 的移到废纸篓，经系统的 `osascript` 调，不加依赖），2026-12-06 在这台 Mac 上实测移进去以后访达里「放回原处」可用。Windows、Linux 的 host 上 `trash` 回 `UNAVAILABLE`，等这两个系统的后台要上时再做；`remove` 三个系统都能用。
- **不做进度和中途取消**：拷贝大文件夹要等到做完才返回，界面这期间显示「正在拷贝…」。Node 的拷贝中途停不下来，停在一半会留下拷了一半的目标，所以不接 `cancel` 帧。
- **不做撤销**：移到废纸篓的从废纸篓放回；别的操作没有撤销。
- **`replace` 是先去掉原来的再放**：两步之间出错的话，原来的那一项已经没了。访达也是这样替换的。
- **符号链接照原样拷**：拷的是链接本身，不是它指向的东西。

## 设计

动到的公开接口：`protocol` 的 `fsContract`（多六个方法），`host-core` 的文件服务实现，`testkit` 的假文件服务。`sdk` 的 `ctx.fs` 是照契约生成的调用代理，自动多出这六个方法，不用改。

```ts
const fsConflictPolicySchema = z.enum(['fail', 'keepBoth', 'replace']);

createFile: { input: { parent, name }, output: fsEntry, risk: 'privileged' }
move:       { input: { source, parent, name, onConflict? }, output: fsEntry, risk: 'privileged' }
copy:       { input: { source, parent, name, onConflict? }, output: fsEntry, risk: 'privileged' }
trash:      { input: { path }, output: {}, risk: 'destructive' }
remove:     { input: { path }, output: {}, risk: 'destructive' }
reveal:     { input: { path }, output: {}, risk: 'safe' }
```

- 名字的规则跟 `mkdir` 一样（不能空、不能是 `.` `..`、不能带 `/` `\` `:`），两处共用一份检查。
- 改名不另设方法：它就是 `parent` 不变的 `move`，少一个方法、少一套重名规则。
- host 的实现放在 `host-core/src/fs/file-operations.ts`（建、挪、拷、删）、`trash.ts`（各系统怎么移到废纸篓）和 `reveal.ts`（在文件管理器里显示），照旧只经 `FileSystem` 这一层用 Node 的文件接口，测试在真实的临时目录上跑。跨盘的 `move`（系统不许直接改名）改成先拷过去再删原来的。

### 考虑过但没选的

- **给废纸篓加一个 npm 依赖**（三个系统都管）：Mac 上系统自带的接口就够、也验过能放回原处；另两个系统现在没有后台要用，用不上的依赖先不加。
- **经访达的自动化移到废纸篓**：第一次会弹「想要控制访达」，没有界面的后台上弹不出来。
- **`copy`、`move` 收一批路径**：重名要一项一项问用户，一批里有的成、有的重名，结果不好表达。

### 怎么验证

- `packages/protocol/src/fs.test.ts`：入参出参的 schema。
- `packages/host-core/src/fs/file-operations.test.ts`、`trash.test.ts`：真实临时目录上的每条规则；`reveal.test.ts`：命令怎么拼。
- `apps/host/src/file-service.test.ts`：经真实 host 进程收发协议帧。
- `packages/testkit/src/fake-file-service.test.ts`：假文件服务的规则跟 host 一致。

## 验收记录

`pnpm check:merge` 在分支上跑、合并时钩子核对，合并后的检查用 `pnpm check:last` 看。

| 验收标准                                      | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createFile`                                  | `packages/host-core/src/fs/file-operations.test.ts`「建出来是空的，返回这一项；同名已存在回 CONFLICT，原来的内容还在」「名字不合法回 INVALID_INPUT；上一级不存在、是文件回 NOT_FOUND」；`apps/host/src/file-service.test.ts`「改盘上的东西（需求 0046）……」                                                                                                                                                                                                       |
| `move`：改名、挪走                            | `packages/host-core/src/fs/file-operations.test.ts`「同一个目录里换名字就是改名；换目录就是挪过去，原处没有了」「目标就是它自己：什么都不做，照常返回」「只换大小写的改名照常改……」「跨盘挪不了直接改名时，先拷过去再删原来的」                                                                                                                                                                                                                                   |
| `copy`                                        | `packages/host-core/src/fs/file-operations.test.ts`「文件夹连里面的一起拷过去，原来的不动；符号链接照原样拷」「拷到同一个目录、换个名字：制作副本」                                                                                                                                                                                                                                                                                                               |
| 重名的三种办法                                | `packages/host-core/src/fs/file-operations.test.ts`「挪」里的「重名：不说怎么办回 CONFLICT、两边都不动；keepBoth 换个名字；replace 只剩挪过来的」，「拷」里的「重名：……keepBoth 往后排，文件夹的数字加在最后；replace 只剩新拷的」                                                                                                                                                                                                                                |
| 来源不存在、放进自己里面、盖掉自己            | `packages/host-core/src/fs/file-operations.test.ts`「来源不存在回 NOT_FOUND；把文件夹挪进它自己里面、动不许动的目录回 INVALID_INPUT」「把文件夹拷进它自己里面、用 replace 盖掉它自己回 INVALID_INPUT；来源不存在回 NOT_FOUND」                                                                                                                                                                                                                                    |
| `trash`，Mac 上能放回原处                     | `packages/host-core/src/fs/trash.test.ts`「Mac：文件、文件夹原处没有了，在废纸篓里；名字带引号、空格、中文也行」「Mac：不存在回 NOT_FOUND」「别的系统的后台还不会：回 UNAVAILABLE，东西不动」；`apps/host/src/file-service.test.ts`「trash：移到废纸篓，原处没有了、废纸篓里有；不存在回 NOT_FOUND」。「放回原处」2026-12-06 在这台 Mac（macOS 26）上手验：用同一个系统接口把一个临时文件移进废纸篓，访达「文件」菜单里的「放回原处」可点，点了文件回到原来的目录 |
| `remove`                                      | `packages/host-core/src/fs/file-operations.test.ts`「文件夹连里面的一起删；符号链接只删链接本身」                                                                                                                                                                                                                                                                                                                                                                 |
| 不许动的目录                                  | `packages/host-core/src/fs/file-operations.test.ts`「不存在回 NOT_FOUND；盘的根目录、主目录、host 的数据目录和它们的上级都不许删」；`apps/host/src/file-service.test.ts`「不许动的目录：主目录、host 的数据目录、盘的根目录挪不走、删不掉、进不了废纸篓」                                                                                                                                                                                                         |
| 没权限、风险等级                              | 没权限照读盘的翻法回 `PERMISSION_DENIED`（`fs-errors.ts` 的 `remoteErrorOf`，`trash.ts` 的 `trashErrorOf`）；风险等级：`packages/protocol/src/fs.test.ts`「建文件、挪、拷要求特权，移到废纸篓、删除是会丢东西的……」                                                                                                                                                                                                                                               |
| `reveal`                                      | `packages/host-core/src/fs/reveal.test.ts`「Mac：让访达打开它所在的目录并选中它」「别的系统的后台还不会：回 UNAVAILABLE，什么都不跑」；`apps/host/src/file-service.test.ts`「不许动的目录：……显示不存在的回 NOT_FOUND」；`packages/protocol/src/fs.test.ts`「在文件管理器里显示一项：不改东西」                                                                                                                                                                   |
| 订着的目录收到推送                            | `apps/host/src/file-service.test.ts`「改盘上的东西（需求 0046）……订着的目录收到推送」                                                                                                                                                                                                                                                                                                                                                                             |
| 假文件服务                                    | `packages/testkit/src/fake-file-service.test.ts`「假文件服务：改盘上的东西（需求 0046）」六条                                                                                                                                                                                                                                                                                                                                                                     |
| host 在真实临时目录上验、经真实进程收发协议帧 | 上面 `file-operations.test.ts`、`trash.test.ts` 都在真实的临时目录上跑；`apps/host/src/file-service.test.ts` 真实进程、进程内各跑一遍                                                                                                                                                                                                                                                                                                                             |
| 契约的入参                                    | `packages/protocol/src/fs.test.ts`「挪和拷：给来源、去哪个目录、叫什么；重名时怎么办可以不给，只认 fail、keepBoth、replace」                                                                                                                                                                                                                                                                                                                                      |
