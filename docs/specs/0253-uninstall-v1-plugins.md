# 0253 第 1 版插件改成卸载、代码留着

> **状态：** 进行中
> **分支：** `chore/uninstall-v1-plugins`

## 背景

0251 把第 1 版的 6 个插件（`agent-tree`、`chat`、`chat-renderers`、`engine`、`file-picker`、`files`）和只属于它们的测试从集成分支上删了。维护者 2026-12-11 更正：「组件插件的代码不能删除，只能是卸载，先不管他」。

所以把它们取回来，但不恢复成要人维护的样子：原样放进一个专门的目录 `uninstalled-plugins/`，留作按新实现重做时的参考，不进工作区、不参与检查、不打包。0251 删掉的工具（`plugins/bundled.json`、待改造名单、`check:engine`、引擎打包那套）是旧做法的工具，不是插件代码，不恢复。

## 用户场景

1. 维护者要重做目录树：打开 `uninstalled-plugins/files/`，旧代码、旧测试都在，`git log --follow` 能看到它原来的历史。
2. 维护者在集成分支上跑 `pnpm check`、`pnpm test`、`pnpm test:e2e`：都不碰 `uninstalled-plugins/`，跟 0251 合进去以后一样全过。
3. 有人改了 `uninstalled-plugins/` 里的文件：快检、合并门槛按改动挑测试时什么都不跑。

## 验收标准

- [ ] A1：6 个插件目录在 `uninstalled-plugins/<名字>/`，内容跟 0251 之前（0135a956）的 `plugins/<名字>/` 逐字一样；插件目录外、只属于它们的测试在 `uninstalled-plugins/related-tests/<原路径>/`：`tests/chain`、`tests/e2e` 下的 `conversation-tree`、`chat-appearance`、`file-picker`、`file-tree`、`settings/settings-agent-tree.spec.ts`，`apps/web/src` 下的 `file-picker.test.tsx`、`settings-file-picker.test.tsx`、`test-hook-file-picker.test.ts`；还有等 K6、K11 重写的设置页签旧测试 `tests/e2e/settings/plugin-settings-tabs.spec.ts`（K6）、`apps/web/src/settings-plugins-tab.test.tsx`、`tests/e2e/settings/plugins-tab.spec.ts`、`plugins-host.ts`（K11），留给它们重写时参考（主对话定）。
- [ ] A2：保留历史：挪动是在 0135a956 上用 `git mv` 做的提交（9b6aebfb 挪 492 个文件，ee5232d1 再挪那四个设置页签测试，全是 100% 相似的改名），再合进这个分支；`git log --follow uninstalled-plugins/<文件>` 追得到原来的提交。
- [ ] A3：不取回的：`plugins/bundled.json`、待改造名单、`check:engine`、引擎打包那套工具不恢复。
- [ ] A4：这个目录不参与任何检查，各工具只加一条排除：oxlint 的 `ignorePatterns`、`.prettierignore`、knip 的 `ignore`、lefthook 里 lint 暂存文件的 `exclude`、两份 Playwright 配置的 `testIgnore`（`testMatch` 按路径后段匹配，`related-tests/tests/e2e/` 也会被认成用例）、引擎名门禁的放行、按改动挑测试（`scripts/lib/affected.ts`，改了它什么都不跑）。tsconfig、vitest、Mac 客户端的 Playwright、jscpd、`check:plugins`、`check:deps`、样式令牌、CSS 模块本来就不扫它；它不在 `pnpm-workspace.yaml` 里，锁文件不变；开发 host 只构建 `plugins/` 下的插件，打包也不带它。密钥、本机路径两项照查（仓库公开，防泄露）。
- [ ] A5：目录里有 `README.md`：维护者 2026-12-11 定的「卸载」，代码留作重做时参考，不维护、不保证能编过；重做某个插件时从这里取，取完删掉对应目录。
- [ ] A6：文档对齐：0251 的需求文档在原处把插件代码和测试的「删」改成「移出、卸载到 `uninstalled-plugins/`」；`docs/plugins.md`、`docs/testing.md`、`docs/architecture.md`、`docs/code-style.md`、仓库的 `CLAUDE.md` 提到的地方改成卸载。
- [ ] A7：`pnpm typecheck`、`pnpm lint`、`pnpm check:unused`、`pnpm check:duplication`、`pnpm check:engine-name`、格式、改到的单测都过；快检过。

## 验收记录

（合并前填）
