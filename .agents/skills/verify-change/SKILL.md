---
name: verify-change
description: 在 OpenAtelier 里改完代码、准备说「做完了」或合并之前用：按改动的范围挑出要重点跑的检查和测试，在真实浏览器里逐条验收需求文档的验收标准，并把证据记进需求文档的验收记录。
---

# 验证改动

目标：用最少的命令拿到能证明「这次改动是对的」的证据，并把证据留在需求文档里。只汇报真的跑过的命令和真实的结果。

## 1. 看清改了什么

```sh
git status --short
git diff --stat alpha...HEAD
```

## 2. 按改动挑测试

开发过程中先跑跟改动直接相关的，最后交给攒批之前统一跑 `pnpm check:quick`（只有一份、自己单合时跑 `pnpm check:merge`）。

| 改到了                                                                         | 先跑                                                  |
| ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `protocol`、`config`、`sdk`、`client-core`，插件的 `shared/`、`client/models/` | `pnpm test --project browser <包名或文件名>`          |
| `ui`、`workbench`，插件的 `client/views/`                                      | 同上；用户看得到的变化再跑 `pnpm test:e2e`            |
| `host-core`，插件的 `host/`，`apps/host`、`apps/cli`                           | `pnpm test --project node <包名或文件名>`             |
| `apps/web`                                                                     | `pnpm test:e2e`                                       |
| `apps/desktop`                                                                 | `pnpm test:desktop`（只在 macOS 上）                  |
| `scripts/`、lint 规则                                                          | `pnpm test --project node scripts`，再跑 `pnpm check` |
| 文档、配置                                                                     | `pnpm check`                                          |
| `package.json`、锁文件、`vendor/`                                              | `pnpm install`，然后 `pnpm check:all`                 |

每个行为改动都要有一个测试：先确认它在改动前会失败（或者在逆着改的情况下会失败），再确认改动后通过。

## 3. 在真实浏览器里验收

对需求文档里的每一条验收标准：

1. 能写成端到端测试的，写成测试（插件自己的 `e2e/`，或者 `tests/e2e/`），测试名直接说明验收的是哪一条。
2. 界面长什么样也要守住的，加截图断言；第一次用 `pnpm test:e2e --update-snapshots` 生成基线，亲眼看过截图再提交。
3. 只能人眼确认的，用 `pnpm test:e2e:headed` 或 `pnpm test:e2e:ui` 看一遍，记下看了什么。
4. 失败时用 `pnpm test:trace` 打开报告，看 trace 里每一步的截图、DOM 和网络请求。

## 4. 记录证据

把需求文档末尾的「验收记录」填完：每条验收标准一行，写测试文件和测试名，或者亲眼确认了什么、用什么命令看的。验收时截的图不入库。修缺陷的分支没有需求文档：确认补上的测试在修之前会失败，在提交信息里写清楚。然后跑 `pnpm check:all`，全部通过才算做完。没跑的检查、没通过的测试，如实写出来，不要说成通过。
