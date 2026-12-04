---
name: merge-to-alpha
description: 在 OpenAtelier 里把做完的需求分支或修缺陷的分支合回 alpha 时用：合并前的检查和自查、用 --no-ff 合并、合并钩子没过时怎么办、推送，以及删掉分支和 worktree。本地检查和验收都过了就自己合，不用等人。alpha → beta、beta → release 只在维护者说了之后才做。
---

# 合回 alpha

前提：需求文档的验收标准都有证据，修缺陷的分支补了会复现缺陷的测试（[verify-change](../verify-change/SKILL.md)），改动都已提交。本地检查和验收都过了，就自己合，不用等人确认。

## 1. 在分支上跑全部检查

```sh
git fetch origin
git merge origin/alpha        # alpha 有了新提交，先合进来，在合并后的代码上验证
pnpm check:merge
```

`pnpm check:merge` 是合并门槛：检查分支名、分支上每个提交的信息、vendor 修改记录、并发分支的改动范围，再跑单测和覆盖率、Chromium 端到端。有任何一项没过，就在分支上修好，不要带着失败去合并。

全过之后它会记下「这棵代码树已经查过」。**合并前不要再改任何文件**（包括没提交的草稿），改了指纹就变，合并时会重跑一遍。

## 2. 自查

对照 [docs/development.md 的合并前自查](../../../docs/development.md#合并前自查)逐条过一遍。有需求文档的，把文档末尾的验收记录填完、状态改成「已完成」，提交。

## 3. 合并

在 `alpha` 所在的 worktree 里：

```sh
git switch alpha
git pull --ff-only origin alpha
git merge --no-ff <分支> -m "<类型>: <描述>" -m "需求：docs/specs/<编号>-<简述>.md"
```

- 合并提交的标题跟普通提交一样写成 `<类型>: <描述>`，commit-msg 钩子会检查。
- `pnpm install` 已经把 `alpha`、`beta`、`release` 设成不快进；拉取远端时用 `--ff-only`，免得生成多余的合并提交。
- 合并时 pre-merge-commit 钩子在合并结果上跑 `pnpm check:merge`。代码跟上一步查过的一模一样（`alpha` 这期间没动过）就直接放行，几秒钟；`alpha` 动过就照常跑一遍。
- 钩子没过时，Git 不会生成合并提交，合并结果留在暂存区：先 `git merge --abort`，回到分支上修好，再从第 1 步重来。不要用 `--no-verify` 绕过。

## 4. 推送和清理

```sh
git push origin alpha
pnpm check:after-merge        # WebKit 端到端、Mac 客户端；可以放后台，挂了用 pnpm check:last 看
git branch -d <分支>
git worktree remove ../OpenAtelier-<简述>
```

`pnpm check:after-merge` 在 `alpha` 的 worktree 里跑，是移出合并门槛的那两项。挂了就从 `alpha` 拉 `fix/` 分支优先修，并告诉派活的那一方——别人会踩着同一个坑。

分支推送过远端的话，再删掉远端分支：`git push origin --delete <分支>`。

修缺陷的分支没有需求文档，合并提交的第二段写清修了什么。

## 发布合并

只在维护者说了之后才做。方式一样：在 `beta` 上 `git merge --no-ff alpha`，在 `release` 上 `git merge --no-ff beta`，然后推送。**合到 `beta` 之前**要在 `alpha` 上把 `pnpm check:all`（含 WebKit 端到端、Mac 客户端）和 `pnpm test:perf` 都跑一遍全过，少一项都不合。
