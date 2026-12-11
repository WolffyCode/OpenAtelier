---
name: merge-to-alpha
description: 在 OpenAtelier 里把做完的需求分支或修缺陷的分支合回 alpha 时用：合并前的快检和自查、交给攒批（pnpm merge:batch）一起合、只有一份或急修时自己用 --no-ff 单合、门槛没过时怎么办、推送，以及删掉分支和 worktree。alpha → beta、beta → release 只在维护者说了之后才做。
---

# 合回 alpha

前提：需求文档的验收标准都有证据，修缺陷的分支补了会复现缺陷的测试（[verify-change](../verify-change/SKILL.md)），改动都已提交。

平时几份分支攒成一批一起合：门槛和合并后检查一批各跑一次，不用一份一份排队、互相顶掉重跑。只有一份等着合、或者急修时，照[单合](#单合只有一份或者急修)的办法自己合。流程的完整说明在 [docs/development.md 的合回 alpha](../../../docs/development.md#合回-alpha)。

从集成分支 `next/<简述>` 拉的需求不合回 alpha，审过后合进那个集成分支；集成分支自己怎么合回 alpha，见 [docs/development.md 的集成分支](../../../docs/development.md#集成分支)。

## 1. 自查

对照 [docs/development.md 的合并前自查](../../../docs/development.md#合并前自查)逐条过一遍。有需求文档的，把文档末尾的验收记录填完、状态改成「已完成」，提交。修缺陷的分支没有需求文档，提交信息里写清修了什么。

## 2. 在分支上跑快检

```sh
git fetch origin
git merge origin/alpha        # alpha 有了新提交，先合进来，在合并后的代码上验证
pnpm check:quick
```

`pnpm check:quick` 是 14 项静态检查加单测（不带覆盖率）。重复代码、引擎名、类型这类问题在这里就查出来，别等到批次的门槛挂了再被踢。全过会记一张快检凭据；**之后再改任何文件都要重跑**，攒批只收分支最新代码有凭据的。

## 3. 交给攒批

把分支名报给攒批的一方（几个人、几个 agent 并行时是协调的那一方）。合并提交的标题默认这样定，要别的标题就一起报上：

- 分支里新加了一份需求文档：`<分支的类型>: <文档标题>（<编号>）`，如 `feat/tree-select` 加了 `# 0088 对话树批量选择` → `feat: 对话树批量选择（0088）`。
- 没有需求文档：分支上第一个提交的标题。

攒批的一方在主检出（`alpha`，干净，跟 `origin/alpha` 一致）跑：

```sh
pnpm merge:batch feat/a 'fix/b=fix: 换一个合并标题' feat/c
```

分支按想合的先后排。命令在 `../OpenAtelier-batch` 里从 `origin/alpha` 拉批次分支，先查每份的分支约定、凭据、合并标题，逐个 `--no-ff` 合上去，跑一遍 `pnpm check:merge`；过了把 `alpha` 快进到批次分支、推送、跑一次 `pnpm check:after-merge`。最后列出合进去的分支和各自的合并提交、踢出去的分支和原因，门槛的输出在 `~/.cache/openatelier/merge-batch/<时刻>/`。

- 门槛没过：先在同一棵树上再跑一次，过了算偶发照合；还挂就对半找出是哪一份，踢出去，其余重新过门槛再合。
- 冲突、分支约定不合、没有凭据、标题不合规范：一开始就踢出去，不挡其余的。
- `alpha` 在攒批期间被别人动了：在新的 `alpha` 上重攒一遍。
- 想先看看这一批过不过、不真合：`pnpm merge:batch --dry-run …`。

## 4. 合进去以后

```sh
git branch -d <分支>
git worktree remove ../OpenAtelier-<简述>
```

分支推送过远端的话，再删掉远端分支：`git push origin --delete <分支>`。

被踢出来的，按给的原因在分支上修好，回到第 2 步再跑快检，排下一批。合并后检查挂了，就从 `alpha` 拉 `fix/` 分支优先修，并告诉协调的一方——别人会踩着同一个坑。结果用 `pnpm check:last` 看。

## 单合：只有一份、或者急修

```sh
git fetch origin
git merge origin/alpha
pnpm check:merge              # 合并门槛：快检的内容加上覆盖率、Chromium 端到端
```

全过之后它会记下「这棵代码树已经查过」。**合并前不要再改任何文件**（包括没提交的草稿），改了指纹就变，合并时会重跑一遍。然后在 `alpha` 所在的 worktree 里：

```sh
git switch alpha
git pull --ff-only origin alpha
git merge --no-ff <分支> -m "<类型>: <描述>" -m "需求：docs/specs/<编号>-<简述>.md"
git push origin alpha
pnpm check:after-merge        # Mac 客户端；在 ../OpenAtelier-after-merge 里跑，不占当前目录；挂了用 pnpm check:last 看
```

- 合并提交的标题跟普通提交一样写成 `<类型>: <描述>`，commit-msg 钩子会检查。
- `pnpm install` 已经把 `alpha`、`beta`、`release` 设成不快进；拉取远端时用 `--ff-only`，免得生成多余的合并提交。
- 合并时 pre-merge-commit 钩子在合并结果上跑 `pnpm check:merge`。代码跟分支上查过的一模一样（`alpha` 这期间没动过）就直接放行，几秒钟；`alpha` 动过就照常跑一遍。
- 钩子没过时，Git 不会生成合并提交，合并结果留在暂存区：先 `git merge --abort`，回到分支上修好再重来。不要用 `--no-verify` 绕过。

合完照第 4 步清理。

## 发布合并

只在维护者说了之后才做。方式一样：在 `beta` 上 `git merge --no-ff alpha`，在 `release` 上 `git merge --no-ff beta`，然后推送。**合到 `beta` 之前**要在 `alpha` 上把 `pnpm check:all`（含 Mac 客户端）和 `pnpm test:perf` 都跑一遍全过，少一项都不合。
