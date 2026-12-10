# 0223 检查代码引用了 CSS 模块里不存在的类

> **状态：** 已完成
> **分支：** `chore/css-module-class-check`

## 背景

0195 收设置页的时候误删了 `canvas.module.css` 里的 `.status`，设置页底下的状态栏还在用它（`settings-status.tsx` 的 `canvasStyles.status`）。CSS 模块里没有的类，Vite 给的是 `undefined`，类型检查、lint、单测都不报，那块界面默默没了样式，到验收截图时才发现（8527c2f 修的）。复审建议待办里「门禁」那行记了这件事。

这份加一项静态检查把它拦在门禁上。插件机制发版前插件冻结（不往 `plugins/*` 加文件），所以不走「给每个 CSS 模块生成类型声明」的路，改成一个脚本扫引用。

## 用户场景

1. 开发者删了一个 CSS 模块里的类，别处还在用：`pnpm check:quick`（和合并门槛）里的「CSS 模块类名」挂，写明哪个文件第几行、写的是什么、哪个 CSS 文件里没有。

## 验收标准

- [x] A1：新检查 `pnpm check:css-modules`（`scripts/check-css-modules.ts`），进静态检查（`scripts/lib/gate-plan.ts`，跟插件合规一样全仓库跑），静态检查从 12 项变 13 项。
- [x] A2：查 `packages/`、`plugins/`、`apps/`、`tests/` 下的 `.ts`、`.tsx`：`import X from './….module.css'`（相对路径）以后的 `X.foo`、`X?.foo`、`X['foo']`，对应 CSS 文件里得有 `.foo`（选择器里的类，含媒体查询里的；`:global(...)` 里的不算）或叫 `foo` 的 `@keyframes`。注释里、import 路径里出现的不算；`X[变量]` 看不出名字，不查。
- [x] A3：在现在的仓库上跑：查出 0 处。全仓库一处对不上就挂，没有基线表（插件冻结期间不会有新代码进 `plugins/*`，现有的又一处都没有，留基线只会是没人用的代码）。
- [x] A4：`docs/code-style.md` 加一条规矩，`docs/development.md`、`docs/testing.md` 的「12 项静态检查」改成 13 项。
- [x] A5：`pnpm check:quick` 过。

## 设计

- 不生成类型声明：要给每个 CSS 模块旁边放一个 `.d.ts`，冻结中的插件里也得加文件；还要改构建。扫引用只动 `scripts/`。
- CSS 里交出来的名字：去掉注释，按 `{` 切出每段选择器（`}`、`;` 之后到 `{` 之前），`@keyframes` 取名字，别的 `@` 规则（`@media` 的条件里有 `0.5px` 这种带点的数）跳过，再去掉 `:global(...)`，剩下的 `.名字` 都算。Vite 的 CSS 模块没开 `localsConvention`，名字原样交出；仓库里的类名也都不带连字符。
- 代码里的引用：注释换成等长空白（行号不变）；`X.名字` 前面不能是字母、`.`、`/`、引号，`'./styles.module.css'` 里的 `styles.module` 不算。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `scripts/lib/gate-plan.test.ts`「全量：13 项照旧」「挑着跑……其余 11 项照旧」「插件合规、CSS 模块类名始终全仓库运行」                                                                                                                                                                                                                                                                                                                            |
| A2       | `scripts/check-css-modules.test.ts`：交出来的名字（选择器、媒体查询里、`@keyframes`；注释、`:global()`、数值不算）；三种写法都查、带行号；别的目录的模块、绑定名不叫 `styles`；注释、import 路径、`styles[变量]` 不算。实测：把 `canvas.module.css` 的 `.status` 临时改名，检查报出 `packages/workbench/src/settings/settings-status.tsx:50 canvasStyles.status → packages/workbench/src/canvas/canvas.module.css 里没有`，正是 0195 漏掉的那处 |
| A3       | 分支上 `pnpm check:css-modules` 通过：151 个文件用到 56 个 CSS 模块（82 个文件在冻结中的插件里），全对得上                                                                                                                                                                                                                                                                                                                                      |
| A4       | 见文档                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A5       | `pnpm check:quick` 在本分支最终的提交上过                                                                                                                                                                                                                                                                                                                                                                                                       |
