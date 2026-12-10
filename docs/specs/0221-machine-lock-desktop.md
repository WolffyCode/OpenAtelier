# 0221 让重检查不再互相顶满机器

> **状态：** 已完成
> **分支：** `chore/machine-lock-desktop`

## 背景

2026-12-09 夜几份合并后检查、快检同时跑，Mac 客户端测试（`pnpm test:desktop`）不排机器锁，跟别的重测试叠在一起把机器顶满，几条不相干的用例跟着偶发失败。其中 `apps/host/src/file-service.test.ts` 的 `watchDir` 那条在没碰文件服务的分支上也挂过（快检，负载 14）：删了 `new.txt` 等的是 `remove`，收到的是 `reset`。

这份只做两件：

1. `pnpm test:desktop` 排进机器锁。
2. 修 `watchDir` 那条偶发。

目录树 ⌘X ⌘V（`plugins/files`）和对话外观等工具请求超时（`plugins/chat`）那两条偶发：插件发版前冻结，暂不修。

## 用户场景

1. 开发者在一个 worktree 跑 `pnpm test:desktop`，另一个 worktree 正在跑门禁：先构建页面，再排队，打出「排队中：前面还有几个；锁在哪个目录手里、从几点起在跑什么」，等门禁跑完才开始跑用例。
2. 只跑几个文件（`pnpm test:desktop tests/desktop/settings.spec.ts`）走轻锁，不等门禁；门禁里套着跑的不自己等自己（跟别的重命令一样，需求 0099）。
3. 机器忙、同一进程里别的监听正好开关：`watchDir` 推送里夹进一次 `reset`，测试照客户端的做法重新列，照样过。

## 验收标准

- [x] A1：`pnpm test:desktop` 构建浏览器端页面在锁外，跑用例前拿机器锁（`scripts/with-machine-lock.ts`）；排队时打出在等谁；带了文件参数走轻锁；`docs/testing.md` 的机器锁一节写上它。
- [x] A2：`watchDir` 的契约写清楚：`reset` 是「说不清哪几项变了，客户端重新 list」，变化太多、目录本身删掉或改名、host 里别的监听开关后对账（需求 0167）都推它；可能夹在任何两条推送之间，同一项可能报不止一次。在协议原处（`packages/protocol/src/fs.ts`）补上。
- [x] A3：`watchDir` 用例改成照推送跟着记目录内容（先订再列，`upsert` 加上、`remove` 去掉、`reset` 重新列），断言「加了的看得到、删了的看不到」；目录本身删掉推 `reset`、不存在的目录订不上照旧。把推 `remove` 弄坏时它挂。
- [x] A4：高负载下（同时跑整套 Node 单测、CPU 压满、不停建删文件）连跑 10 遍都过。
- [x] A5：`pnpm check:quick` 过。

## 设计

- `package.json` 的 `test:desktop`：`pnpm --filter @openatelier/web run build:test && node scripts/with-machine-lock.ts playwright test --config tests/desktop/playwright.config.ts`。构建放在锁外：它不起浏览器、不起 host，排着队构建只会让后面的人等更久。`--config` 的值不算「只跑一部分」（`hasPartialTarget` 本来就跳过它），所以整套拿机器锁、带文件参数拿轻锁。
- `watchDir` 偶发的原因：同一进程里所有系统目录监听共用一条事件流，任何一个开关以后，其余开着的过 500 毫秒各对一次账（需求 0167 的 `SystemWatchRegistry`）；只看一层的监听对账就是报一次「说不清是哪一项」，`watchDir` 推 `reset`。这是 0167 定下、接受了代价的做法，原来的用例却盯着「下一条一定是 `remove`」，测的是推送的先后，不是客户端看到的结果。改断言，不改产品。

## 改了别的线的文件

这几条线都关着，没叫醒，按下面写明：

| 文件                                                                   | 归谁                               | 改了什么、为什么                                                       |
| ---------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------- |
| `package.json`（`test:desktop` 一行）、`docs/testing.md`（机器锁一节） | 公共层                             | 让 Mac 客户端测试排机器锁，跟别的重命令一样，不再跟门禁叠在一起        |
| `apps/host/src/file-service.test.ts`（`watchDir` 那条用例）            | 文件服务（目录树、文件服务那条线） | 原来盯着推送的先后，契约允许夹 `reset`；改成断言照推送算出来的目录内容 |
| `packages/protocol/src/fs.ts`（`fsWatchEventSchema` 的注释）           | 文件服务的协议                     | 0167 加了「对账也推 `reset`」，契约注释没跟着改；在原处补上，不改结构  |

## 改了预期的用例

- `file-service.test.ts`「watchDir：先订再改，增推 upsert、删推 remove……」改成「watchDir：先订再改，照推送跟着记的目录内容跟盘上一致……」：不再断言下一条推送一定是 `upsert`、再下一条一定是 `remove`，改成照推送记目录内容、等到内容对上。理由见「设计」。这不是放宽：把推 `remove` 弄坏（删掉的不推），它等不到文件消失，挂。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | 另起 `node scripts/with-machine-lock.ts sleep 25` 拿着机器锁，再跑 `pnpm test:desktop --list`：先构建，再打出「排队中：前面还有 1 个；锁在 …OpenAtelier-card-motion 手里……在跑「pnpm check:quick」」「……锁在 …OpenAtelier-shell-frameless 手里……在跑「sleep 25」」，锁放了才列出 22 条 |
| A2       | 见 `packages/protocol/src/fs.ts` 的注释                                                                                                                                                                                                                                                |
| A3       | 临时用例（不入库）：收到 `upsert` 后在同一个 host 里开关一次别的目录的监听，过 700 毫秒再删，下一条推送就是 `reset`，原来的断言照这个顺序必挂；新用例在本机正常跑过，把推 `remove` 弄坏（`pushChanges` 不推 `remove`）后挂（等不到文件消失，30 秒超时）                                |
| A4       | 同时开着：整套 Node 单测循环跑、8 个进程压满 CPU、3 个进程不停建删文件；`file-service.test.ts` 整个文件连跑 10 遍（两种 host 各一条 `watchDir`），全过，跑的时候 1 分钟负载 39～118                                                                                                    |
| A5       | `pnpm check:quick` 在本分支最终的提交上过                                                                                                                                                                                                                                              |

**复现。** 埋点（不入库）记下每次 `reset` 从哪来，在负载 40～156（CPU 压满、3～4 个进程不停建删文件、另跑整套 Node 单测）下：整个文件跑 15 + 40 遍、整套 Node 单测跑 10 遍，`watchDir` 都没挂，`watched` 这个目录一次也没被对账。自然条件下要正好在「收到 `upsert` 之后、删文件之前」那几十毫秒里有别的监听开关，没撞上。上面的临时用例把这个时机固定下来，复现出跟快检里一模一样的现象（等 `remove` 收到 `reset`）。别的能推 `reset` 的路（系统监听报错、报不出名字、目录不在了）也都是契约允许的「说不清」，新断言对它们一样成立。
