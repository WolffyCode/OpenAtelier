# OpenAtelier 开发规范

`AGENTS.md` 是指向本文件的软链接，只改 `CLAUDE.md`。

本仓库是公开仓库：不提交密钥、个人信息、公司内部资料和本机绝对路径。

## 分支

| 分支 | 用途 | 代码从哪来 |
|---|---|---|
| `alpha` | 开发集成（默认分支） | 需求分支合并进来 |
| `beta` | 打包试用 | 只从 `alpha` 合并 |
| `release` | 正式发布 | 只从 `beta` 合并 |

## 一个需求怎么做

1. 从最新的 `alpha` 拉分支，命名 `feat/<简述>`，修问题用 `fix/<简述>`。
2. 在需求分支上实现和验证。
3. 合并回 `alpha`（`git merge --no-ff`），删掉需求分支。
4. 要试用时，把 `alpha` 合并到 `beta`，在 `beta` 上打包。
5. 试用通过要发布时，把 `beta` 合并到 `release`。

不直接在 `alpha`、`beta`、`release` 上改代码。在 `beta` 上发现的问题，同样从 `alpha` 拉 `fix/` 分支修，再合并到 `beta`。
