# 0253 第 1 版插件改成卸载、代码留着

> **状态：** 已完成
> **分支：** `chore/uninstall-v1-plugins`

## 背景

0251 把第 1 版的 6 个插件（`agent-tree`、`chat`、`chat-renderers`、`engine`、`file-picker`、`files`）和只属于它们的测试从集成分支上删了。维护者 2026-12-11 更正：「组件插件的代码不能删除，只能是卸载，先不管他」。

所以把它们取回来，但不恢复成要人维护的样子：原样放进一个专门的目录 `uninstalled-plugins/`，留作按新实现重做时的参考，不进工作区、不参与检查、不打包。0251 删掉的工具（`plugins/bundled.json`、待改造名单、`check:engine`、引擎打包那套）是旧做法的工具，不是插件代码，不恢复。

## 用户场景

1. 维护者要重做目录树：打开 `uninstalled-plugins/files/`，旧代码、旧测试都在，`git log --follow` 能看到它原来的历史。
2. 维护者在集成分支上跑 `pnpm check`、`pnpm test`、`pnpm test:e2e`：都不碰 `uninstalled-plugins/`，跟 0251 合进去以后一样全过。
3. 有人改了 `uninstalled-plugins/` 里的文件：快检、合并门槛按改动挑测试时什么都不跑。

## 验收标准

- [x] A1：6 个插件目录在 `uninstalled-plugins/<名字>/`，内容跟 0251 之前（0135a956）的 `plugins/<名字>/` 逐字一样；插件目录外、只属于它们的测试在 `uninstalled-plugins/related-tests/<原路径>/`：`tests/chain`、`tests/e2e` 下的 `conversation-tree`、`chat-appearance`、`file-picker`、`file-tree`、`settings/settings-agent-tree.spec.ts`，`apps/web/src` 下的 `file-picker.test.tsx`、`settings-file-picker.test.tsx`、`test-hook-file-picker.test.ts`；还有等 K6、K11 重写的设置页签旧测试 `tests/e2e/settings/plugin-settings-tabs.spec.ts`（K6）、`apps/web/src/settings-plugins-tab.test.tsx`、`tests/e2e/settings/plugins-tab.spec.ts`、`plugins-host.ts`（K11），留给它们重写时参考（主对话定）。
- [x] A2：保留历史：挪动是在 0135a956 上用 `git mv` 做的提交（9b6aebfb 挪 492 个文件，ee5232d1 再挪那四个设置页签测试，全是 100% 相似的改名），再合进这个分支；`git log --follow uninstalled-plugins/<文件>` 追得到原来的提交。
- [x] A3：不取回的：`plugins/bundled.json`、待改造名单、`check:engine`、引擎打包那套工具不恢复。
- [x] A4：这个目录不参与任何检查，各工具只加一条排除：oxlint 的 `ignorePatterns`、`.prettierignore`、knip 的 `ignore`、lefthook 里 lint 暂存文件的 `exclude`、两份 Playwright 配置的 `testIgnore`（`testMatch` 按路径后段匹配，`related-tests/tests/e2e/` 也会被认成用例）、引擎名门禁的放行、按改动挑测试（`scripts/lib/affected.ts`，改了它什么都不跑）。tsconfig、vitest、Mac 客户端的 Playwright、jscpd、`check:plugins`、`check:deps`、样式令牌、CSS 模块本来就不扫它；它不在 `pnpm-workspace.yaml` 里，锁文件不变；开发 host 只构建 `plugins/` 下的插件，打包也不带它。密钥、本机路径两项照查（仓库公开，防泄露）。
- [x] A5：目录里有 `README.md`：维护者 2026-12-11 定的「卸载」，代码留作重做时参考，不维护、不保证能编过；重做某个插件时从这里取，取完删掉对应目录。
- [x] A6：文档对齐：0251 的需求文档在原处把插件代码和测试的「删」改成「移出、卸载到 `uninstalled-plugins/`」；`docs/plugins.md`、`docs/testing.md`、`docs/architecture.md`、`docs/code-style.md`、仓库的 `CLAUDE.md` 提到的地方改成卸载。
- [x] A7：`pnpm typecheck`、`pnpm lint`、`pnpm check:unused`、`pnpm check:duplication`、`pnpm check:engine-name`、格式、改到的单测都过；快检过。

## 以后

- `uninstalled-plugins/` 里旧插件本身只减不加：只用来取走（重做某个插件时）和删掉。`related-src/` 收真实代码里挪出来、只为旧插件存在的壳子代码，当参考（需求 0261）；别的新东西不往里放。它对各项检查整个放行，往里加代码就等于绕过检查；现在没有门禁拦，维护者说了先不管，真出现再加。

## 验收记录

| 标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                     |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1   | 审核员 dbb3bbfa 按 0135a956 的 6 个插件目录加 13 个 related-tests 路径逐个比 blob：496 个文件全一致、没有缺的，目录里只多一个 README.md                                                                                                                                                                                                                                      |
| A2   | 9b6aebfb（父提交 0135a956）、ee5232d1 的改名全是 100% 相似；审核员抽查 `git log --follow`：`files/plugin.json` 追到 0106，`file-tree.spec.ts` 追到 0074，`settings-plugins-tab.test.tsx` 追到 0242 一审                                                                                                                                                                      |
| A3   | 相对 da3b90f6 没有恢复 `plugins/bundled.json`、`scripts/lib/pending-plugins.ts`、`check:engine`、`scripts/release/engine-modules.ts`                                                                                                                                                                                                                                         |
| A4   | 三份 Playwright 配置 `--list` 里没有这个目录（端到端 186 条、性能 4 条、Mac 客户端 28 条）；`vitest list` 337 个文件里没有；`affected.test.ts`「卸载了的插件：什么都不跑」；`check-engine-name.test.ts`「只放行门禁自己的脚本和卸载了的插件」（`uninstalled-plugins-extra/` 照样报）；锁文件、`pnpm-workspace.yaml`、tsconfig、vitest 配置、`.jscpd.json` 相对 da3b90f6 没动 |
| A5   | `uninstalled-plugins/README.md`                                                                                                                                                                                                                                                                                                                                              |
| A6   | 审核员核过 CLAUDE.md 第 6 条、architecture、code-style、plugins、testing、0251 需求文档说法一致                                                                                                                                                                                                                                                                              |
| A7   | Mac mini 在 3aef700a 上快检 15 项全过；本机在最终提交上 `pnpm check:merge`（全量）全过                                                                                                                                                                                                                                                                                       |
