# 0076 文件服务能按名字找文件夹里的文件

> **状态：** 已完成
> **分支：** `feat/contract-file-index`

## 背景

目录树要能在打开的文件夹里按名字找文件：⌘F 在树里搜（包括没展开的），以后 ⌘P 按名字打开文件。现在能用的只有 `workspaces.searchFiles`，它转给内部引擎，每次现走一遍目录、最多 2 万项、写死跳过 `vendor` 这些目录：6 万多个文件的仓库搜不全，我们仓库自己的 `vendor/cordis` 也搜不到。VS Code、openidea 都是先把文件清单列好放在内存里，打字时只在内存里筛。

这一份只做后台：host 给打开的文件夹建一份常驻的文件清单，提供按名字找的方法。树里怎么显示搜索结果在下一份。

## 用户场景

1. 用户在目录树里按 ⌘F 打 `fpm`，几十毫秒内找到 `file-picker-menu.ts`，哪怕它在没展开的文件夹里。
2. 用户在 6 万多个文件的仓库里搜，不会只搜前 2 万个；`node_modules`、`.gitignore` 忽略的不出现在结果里。
3. 用户在终端里新建了一个文件，再搜就能搜到；删掉的不再出现。

## 验收标准

- [x] 第一次在一个文件夹里找时，host 在后台把它列一遍建成文件清单（照 `.gitignore`，不进 `.git` 这些版本库目录，不跟着链接进目录），建好之前的查询等它建好再答；之后的查询只在内存里筛。
- [x] 名字匹配照 IDEA 的驼峰规则：第一个字落在词首，之后每个字要么紧跟上一个、要么落在词首（`fpm` 对上 `file-picker-menu.ts`，`watch` 对不上 `raw-chat`）；也能要求连续匹配。空格分开的几段都要对上。名字全对上 > 名字开头对上 > 名字里对上 > 驼峰对上 > 路径里对上，同分时短的在前。
- [x] 每条结果带从文件夹往下的各级（显示的名字和路径，由 host 拆好）、名字里命中的字的位置；结果太多时只给前 N 条（默认 50，最多 500）并标明还有。
- [x] 文件夹里加、删、改名、改 `.gitignore` 后，再查的结果跟着变。
- [x] 一个文件夹 10 分钟没人查就放掉它的清单和监听；同时最多留 8 份。
- [x] 10 万个文件的文件夹：建清单 ≤ 3 秒，每次查询 host 内 p95 ≤ 50 毫秒，清单占内存 ≤ 50 MB（`pnpm test:perf:host`）。
- [x] 文件夹不存在、不是目录回 `NOT_FOUND`；调用方取消时停下。
- [x] 目录树、文件清单默认不显示的名字（`.git`、`.DS_Store` 这些）只在文件契约里写一份。

## 设计

**接口**（`packages/protocol/src/fs.ts`）：

```ts
/** `fs.findFiles` 不给 `limit` 时最多几条。 */
export const FS_FIND_DEFAULT = 50;
/** `fs.findFiles` 最多几条：目录树里搜最多显示 500 条。 */
export const FS_FIND_MAX = 500;
/** 目录树和文件清单默认不显示的名字：版本库的数据目录和系统自己的小文件（照 VS Code 的 files.exclude）。 */
export const FS_HIDDEN_NAMES: readonly string[];

findFiles: defineRpc({
  input: z.object({
    root: path, // 在哪个文件夹里找
    query: z.string().min(1), // 空格分开的几段都要对上；含 / 时也对路径
    kinds: z.array(fsKindSchema).min(1).optional(), // 不给是文件和文件夹都要
    isContiguous: z.boolean().optional(), // 连续匹配，不给是驼峰模糊
    limit: z.number().int().min(1).max(FS_FIND_MAX).optional(),
  }),
  output: z.object({
    items: z.array(
      z.object({
        path,
        kind: fsKindSchema,
        segments: z.array(fsSegmentSchema).min(1), // 从 root 下面一层到它自己
        hits: z.array(z.number().int().nonnegative()), // 名字里命中的字的位置
      }),
    ),
    isTruncated: z.boolean(),
  }),
  risk: 'read',
});
```

**为什么这样定**：

- 清单放在 host-core 的文件服务里，不放进插件的后台半：它要跟 `list` 用同一套路径规则、排除 host 自己的数据目录、跳过 macOS 受隐私保护的位置，这些都在 host-core 里；插件只能依赖 `sdk`，用不到。
- 照 `.gitignore`：`node_modules`、构建产物不进结果，跟 VS Code、openidea 一样；不写死跳过的目录名（内部引擎写死跳过 `vendor`，我们的 `vendor/cordis` 就搜不到了）。只认文件夹里面的 `.gitignore`，文件夹上级的不管。
- 建好之前等它建好：10 万个文件 3 秒以内，界面那边显示「正在建索引」；不另开一个推进度的话题，等以后真需要再加。
- 文件变了靠对整个文件夹开一个递归监听（Node 的 `fs.watch` 递归，macOS 上是 FSEvents），攒 100 毫秒一批再改清单；改了 `.gitignore` 就整个重建。
- 驼峰匹配照 IDEA：VS Code 的「字按顺序出现就算」在大仓库里噪音多（效果稿里试过，`watch` 会对上 `raw-chat`）。新查询以上一次查询开头时，只在上一次的命中里筛（照 VS Code 的 `rawSearchService`）。
- 默认不显示的名字原来写在目录树插件里，文件清单也要用，挪进文件契约，两边从这一处取。

**考虑过没选的**：

- 照旧用 `workspaces.searchFiles`：每次现走、有上限、写死跳过，见背景。
- 用 ripgrep 列文件：要随客户端带一个程序，体积和打包另外评估，留给第二步的「在文件中搜索」。
- 用 `git ls-files`：不是 git 仓库的文件夹就没有了，还要另外跑进程。

**怎么验证**：host-core 单测在临时目录里摆文件验清单、`.gitignore`、监听更新、匹配和排序；`apps/host` 的契约测试经协议帧调；性能基准放进 `apps/host/src/file-service.perf.ts`。

## 已定的默认

- 结果默认 50 条，最多 500 条；清单最多 30 万项，再多的不进清单。
- 只认文件夹里面的 `.gitignore`，不认上级的和全局的。
- 不跟着符号链接进目录（防成环），链接本身算一项。
- 10 分钟没人查就放掉，同时最多 8 份，多了先放最久没用的。

## 验收记录

| 验收标准                                                                                          | 怎么验的                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 第一次找时建清单（照 `.gitignore`、不进版本库目录、不跟链接进目录），建好前等着，之后只在内存里筛 | `packages/host-core/src/fs/file-index.test.ts`「照各层的 .gitignore（含 ! 改回来的）…」；`file-indexes.test.ts`「第一次找时建清单、订整个文件夹；之后同一个文件夹共用一份」                                                                                                                                                |
| 驼峰匹配、连续匹配、几段都要对上、排名                                                            | `name-match.test.ts`「驼峰匹配」「排名」两组；`file-index.test.ts`「接着上一次打字时只在上一次的命中里筛，结果跟从头找一样」                                                                                                                                                                                               |
| 结果带各级和命中位置，只给前 N 条并标明还有                                                       | `file-index.test.ts`「每条结果带从文件夹往下的各级和名字里命中的字…」「结果多于上限时只给前几条并标明还有」；`top-matches.test.ts`；契约的形状：`packages/protocol/src/fs.test.ts`「按名字找…」                                                                                                                            |
| 盘上加、删、改名、改 `.gitignore` 后跟着变                                                        | `file-index.test.ts`「加了、删了的文件和整个新文件夹跟着变…」「改了 .gitignore 整个重建」；`file-indexes.test.ts`「盘上变了攒 100 毫秒一批改进清单；说不清哪里变了就整个重建」；经协议帧连真的递归监听：`apps/host/src/file-service.test.ts`「findFiles（需求 0076）…之后盘上加的文件也找得到…」（真实进程、进程内各一遍） |
| 10 分钟没人找就放掉，最多 8 份                                                                    | `file-indexes.test.ts`「10 分钟没人找就放掉、退订；最多留 8 份，多了先放最久没用的」                                                                                                                                                                                                                                       |
| 10 万个文件：建清单 ≤ 3 秒、查询 p95 ≤ 50 毫秒、内存 ≤ 50 MB                                      | `apps/host/src/file-service.perf.ts`「10 万个文件…」（2026-12-06，机器负载约 12）：建清单 287.7 ms（事件循环最长阻塞 33 ms），占内存约 13.2 MB；查询 p50 11.3 ms、p95 23.6 ms、最慢 26.3 ms（40 次）                                                                                                                       |
| 不存在、不是目录 `NOT_FOUND`，取消时停下                                                          | `file-indexes.test.ts`「文件夹不存在、是文件回 NOT_FOUND…」「调用方取消时不再等清单建好」；`file-index.test.ts`「放掉以后还在建的停下…」                                                                                                                                                                                   |
| 默认不显示的名字只写一份                                                                          | `FS_HIDDEN_NAMES` 在 `packages/protocol/src/fs.ts`，host 的文件清单（`file-index.ts`）、假文件服务和目录树插件（`plugins/files/src/client/models/tree-rows.ts`）都从它取；假服务的找法：`packages/testkit/src/fake-file-service.test.ts`「findFiles：…」                                                                   |
