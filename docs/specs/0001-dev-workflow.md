# 0001 搭建开发规范、目录骨架和测试通道

> **状态：** 已完成
> **分支：** `chore/dev-workflow`

## 背景

仓库目前只有初始提交。开始写功能之前，先把所有人（包括 AI agent）都要遵守的开发规范、目录划分和测试通道搭起来：不管换哪个人、哪个 AI 来写，写出来的代码都一致；能用工具强制的规则一律由工具强制。整个流程在本地完成，不依赖线上的 CI。

## 用户场景

1. 一个新加入的开发者或 agent 读完 `CLAUDE.md` 和它链接的文档，就知道一个需求从写需求文档到合回 `alpha` 的每一步、每一步要留下什么。
2. 写代码时，格式、命名、函数长度、依赖方向这些规则，写错了在提交时或 `pnpm check` 里就会被拦下，不用靠人记。
3. 想看测试过程时，能弹出真实的浏览器窗口或 Playwright 的 UI 模式；平时无头跑。
4. 合回 `alpha` 时，钩子在合并结果上把全部检查和测试再跑一遍，没过就合不进去。

## 验收标准

- [ ] 执行 `pnpm install` 之后，`pnpm check` 全部通过：格式、lint、类型、依赖边界、没人用的代码和依赖、重复代码、本机路径、密钥、分支约定
- [ ] `pnpm test`、`pnpm test:e2e`、`pnpm test:desktop` 在本机都能通过；每条测试通道都有一个守卫用例，通道配置被改错时它会失败
- [ ] 每条自定义检查规则都有测试：违规的例子会被拦下，合规的例子能通过
- [ ] 目录分清后台服务、Mac 客户端、浏览器端、命令行、预留的手机端、公共核心包和插件；V1 要用的依赖一次装好
- [ ] 用 `git merge --no-ff` 合进 `alpha` 时，钩子会在合并结果上跑 `pnpm check:all`，并检查合进来的分支；`alpha`、`beta`、`release` 上不能快进合并
- [ ] 文档写清从写需求到合回 `alpha` 的每一步、每一步要留下的证据，以及每条编程规范是由工具强制还是靠自查

## 验收记录

| 验收标准                                       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check` 全部通过                          | 在新克隆里执行 `pnpm install --frozen-lockfile` 后跑 `pnpm check`，九项全部通过                                                                                                                                                                                                                                                                                                                                                                      |
| 三条测试通道在本机通过，每条有守卫用例         | `pnpm check:all` 通过（macOS）。守卫用例：`packages/client-core/src/environment.test.ts`、`packages/workbench/src/environment.test.ts`、`packages/host-core/src/environment.test.ts`、`tests/e2e/web-entry.spec.ts`（Chromium、WebKit）、`tests/desktop/launch.spec.ts`。反向验证：临时把核心包和 workbench 的测试挪进 Node 项目，两个浏览器守卫用例都失败                                                                                           |
| 自定义检查规则都有测试                         | `scripts/lint-rules/plugin.test.ts`（四条 lint 规则，各有合规和违规的例子）、`scripts/check-dependencies.test.ts`、`scripts/check-public-hygiene.test.ts`、`scripts/check-vendor-manifest.test.ts`、`scripts/lib/branch.test.ts`、`scripts/lib/commit-message.test.ts`、`scripts/lib/git.test.ts`。反向验证：临时让 `protocol` 依赖 `react` 和 `sdk`，`pnpm check:deps` 报出两处；在 `protocol` 里用 `process` 和 `document`，类型检查和 lint 都报错 |
| 目录分清各端，V1 依赖一次装好                  | 目录见 `docs/architecture.md`；`pnpm check:deps` 检查 16 个包的依赖方向；还没用上的依赖记在 `knip.jsonc`，`pnpm check:unused` 通过                                                                                                                                                                                                                                                                                                                   |
| 合进 `alpha` 时钩子跑全部检查，不能快进        | 在临时克隆里做了三次合并：合一个提交信息不合规范的分支，钩子报「提交信息不合规范」，没有生成合并提交；合一个改了 `packages/sdk` 的 `feat/plugin-agents` 分支，钩子报「超出了分支的范围」，没有生成合并提交；合一个合规的分支，钩子里十二项全部通过，本来可以快进，也生成了合并提交                                                                                                                                                                   |
| 文档写清每一步、每一步的证据、每条规范怎么保证 | `docs/development.md`、`docs/code-style.md`（每条规范标了门禁或自查）、`docs/testing.md`、`docs/specs/README.md`                                                                                                                                                                                                                                                                                                                                     |
