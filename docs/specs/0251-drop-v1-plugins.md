# 0251 第 1 版插件移出 plugins/、删掉待改造名单

> **状态：** 已完成
> **分支：** `chore/drop-v1-plugins`

## 背景

0242（K3）让插件不再编进软件以后，还是第 1 版清单的 6 个插件（`agent-tree`、`chat`、`chat-renderers`、`engine`、`file-picker`、`files`）一个都不加载。当时的做法是把它们和依赖它们的测试冻结进待改造名单（`scripts/lib/pending-plugins.ts`），各项检查跳过名单，第三、四版再逐个改造。

维护者 2026-12-11 改了主意：「现在存在的组件插件不用过度适配，可以直接卸载，因为我们做完插件机制后，也需要每个插件按照最新的实现从新做一遍，我们现在的目标是把插件机制给做出来。」所以这份在集成分支 `next/plugin-skeleton` 上把它们移出 `plugins/`，名单清空后，名单这套机制也整个删掉。维护者随后更正「组件插件的代码不能删除，只能是卸载」：插件代码和只属于它们的测试由 0253 原样放进 `uninstalled-plugins/`，不维护、不参与检查。

## 用户场景

1. 维护者在集成分支上跑 `pnpm typecheck`、`pnpm lint`、`pnpm check:duplication`、`pnpm check:unused`、`pnpm test`、`pnpm test:e2e`：都是工具原本的命令，没有哪条按名单跳过什么，照常全过。
2. 有人新加一个插件目录、清单还是第 1 版：`pnpm check:plugins` 报 `first-format`，要照第 2 版写。
3. 维护者翻 `docs/plugins.md`、`docs/testing.md`、`docs/architecture.md`：找不到指向这几个插件、测试原位置的路径。

## 验收标准

- [x] A1：`plugins/` 下只剩 `demo-card`、`demo-service`；6 个第 1 版插件的目录移走了（0253 卸载到 `uninstalled-plugins/`），`plugins/bundled.json` 删了。`tests/fixtures/plugins/` 不动。
- [x] A2：名单里的测试都从原位拿掉了（0253 卸载到 `uninstalled-plugins/related-tests/`，K6、K11 名下的四个留给它们重写时参考）：`tests/chain`、`tests/e2e/conversation-tree`、`chat-appearance`、`file-picker`、`file-tree`，`apps/web/src/file-picker.test.tsx`、`settings-file-picker.test.tsx`、`test-hook-file-picker.test.ts`、`settings-plugins-tab.test.tsx`，`tests/e2e/settings/settings-agent-tree.spec.ts`、`plugin-settings-tabs.spec.ts`、`plugins-tab.spec.ts`、`plugins-host.ts`。
- [x] A3：待改造名单机制整个删掉：`scripts/lib/pending-plugins.ts`；`check:plugins` 的四条名单门禁和比较基准的判断（`scripts/lib/git.ts` 里只给它用的几个函数一起删）；`scanPlugins` 不再收名单。
- [x] A4：为接名单包的一层退回原样：`typecheck`、`lint`、`lint:fix`、`check:duplication` 回到直接调 `tsc`、`oxlint`、`jscpd`，`scripts/typecheck.ts`、`lint.ts`、`check-duplication.ts`、`lib/child-process.ts` 删掉，lefthook 的 lint 回到直接调 oxlint；knip 配置从 `knip.config.ts` 回到 `knip.jsonc`；vitest（含 `coverage.exclude`）、三份 Playwright 配置不再读名单。
- [x] A5：只为引擎插件存在的删掉：`pnpm check:engine`、`vitest.engine.config.ts`、`scripts/lib/engine-contract.ts`，门槛里的「引擎契约和主链路验收」那一项（`GateMode` 只剩种类，改成 `GateKind`），`tsconfig` 里的契约和主链路目录；从引擎插件读声明的 `scripts/lib/engine-declaration.ts`；`check:deps` 里「引擎的包只在引擎插件里、版本写死」那条；打包时单独装进应用包的引擎 `node_modules` 和对它的核对（`scripts/release/engine-modules.ts`），打 host 时把引擎的包留在外面的那条；`pnpm-workspace.yaml` 里只为引擎和这几个插件的依赖写的条目（发版冷却期的例外、不装 Claude SDK 自带的 claude、放行 node-pty 等的安装脚本）。
- [x] A5′：引擎名门禁留着（主对话 2026-12-11 定：引擎名不许进产品代码是产品规矩，引擎重做前各线写的新代码也要守）：引擎的名字只写在门禁脚本自己里，除了这个文件哪里都不放行；引擎重做时把名字搬回引擎插件的声明、放行引擎插件。
- [x] A6：只为这几个插件存在的别的东西删掉：web 对文件选择器的依赖；`scripts/lib/affected.ts` 里插件对应端到端用例组的表（改了插件端到端跑全量，跟原来表里没有的插件一样）；样式基线里两个插件的条目；`apps/web/build.test.ts` 里查已删插件 id 的那几条；testkit 里只给它们用的帮手（对话测试台 `startChatBed` 和 agent对话框的操作、`cardRoot`、引擎隔离环境 `createIsolatedEnvironment` / `startHostIn`、假模型接口、假文件选择器、造对话的 `emptyConversationOf` / `QUIET_AGENT_FIELDS`）；测试钩子单测里只给文件选择器用的假文件服务和插件种类参数；`pnpm-lock.yaml` 跟着少掉它们的依赖。
- [x] A7：文档改成现在的样子：`docs/plugins.md`（名单一节删掉、注册位置表的例子换成还在的插件和夹具）、`docs/testing.md`、`docs/architecture.md`、`docs/development.md`、`docs/code-style.md`、`docs/releasing.md`、仓库的 `CLAUDE.md`。0242 等旧需求文档不改。
- [x] A8：插件机制本身（`host-core`、`client-core`、`sdk`、`protocol` 的加载、注册、ctx）不改；两个 demo 插件和 `tests/fixtures/plugins` 下的夹具留着。
- [x] A9：`pnpm typecheck`、`pnpm lint`、`pnpm check:unused`、`pnpm check:duplication`、`pnpm check:plugins`、改到的单测都过；快检过。

## 交给 K6、K11 重写的测试

名单里有两组不是只依赖这几个插件、而是在等插件机制别的部分，也一起从原位拿掉了（0253 卸载到 `uninstalled-plugins/related-tests/` 留作参考），由对应的那份按新写法重写：

- `tests/e2e/settings/plugin-settings-tabs.spec.ts`（插件登记的设置页签）：等 K6 的夹具打包由 host 发给页面，K6 重写。
- `apps/web/src/settings-plugins-tab.test.tsx`、`tests/e2e/settings/plugins-tab.spec.ts`（设置的「插件」页签，连同它起测试 host 的 `plugins-host.ts`）：K11 重写。

## 以后

- 对话、目录树、文件选择器这些功能在骨架合回 `alpha` 以后会暂时没有，直到按新实现重做；合回之前怎么办由维护者定。
- testkit 的假文件服务 `createFakeFileService`（连同 `manyFiles`、`FAKE_ICONS`）和假对话 host 一族现在除了自测没有使用者，按通用的测试工具留着：重做文件、对话插件时接上，不当冗余代码删。
- 插件机制核心里只给这几个插件用的部分（比如旧 ctx 的 `ctx.remote`）留给 K5、K6 处理，这份不碰。

## 验收记录

| 标准 | 怎么验的                                                                                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1   | `ls plugins` 只剩 `demo-card`、`demo-service`；`git grep` 已删插件的包名、目录、`bundled.json` 没有活引用（审核员 dbb3bbfa 一审核过）                                                                |
| A2   | 提交 2499a62c 里这些路径都是删除；`pnpm check:merge` 的端到端全量照常过                                                                                                                              |
| A3   | `scripts/check-plugins.ts` 回到 0242 前的写法，`scanPlugins(root, files)`；`scripts/check-plugins.test.ts`「第 1 版清单」报 `first-format`；`check-plugins-cli.test.ts` 三条                         |
| A4   | 审核员对着 0242 合并前的 d6125b39 逐个比过：`lefthook.yml`、三份 Playwright 配置一字不差，`package.json` 只少 `check:engine`，`git.ts` 的 `changeBase` 回到原写法                                    |
| A5   | `pnpm check:deps` 过、`check-dependencies.test.ts`「Electron 只在 Mac 客户端里，且版本写死」；`gate-plan.test.ts` 的门槛不再有引擎那一项；`bundles.test.ts`「打包入口打出的 host.js 不编进任何插件」 |
| A5′  | `check-engine-name.test.ts`：只放行门禁脚本自己，锁文件、工作区配置、插件目录都不放行；审核员在临时 worktree 放违规文件实测能拦内容和路径；`pnpm check:engine-name` 过                               |
| A6   | `affected.test.ts`「只改了插件」几条；`pnpm check:unused`、`pnpm check:style-tokens` 过；`apps/web/build.test.ts`、`test-hook.test.ts` 过                                                            |
| A7   | 审核员一审、复审按「主链路、假模型、引擎契约、待改造、名单外、check:engine、tests/chain、引擎靠」全仓 grep（除 docs/specs、decisions）只剩意思不同的一处                                             |
| A8   | 审核员核过 `host-core`、`client-core`、`sdk`、`protocol`、`workbench`、`tests/fixtures` 一行没改；`apps/host` 只改了 `repo-plugins.ts`、两个测试入口的注释                                           |
| A9   | Mac mini 在 2499a62c 上快检 15 项、`test:desktop` 28 个全过；本机 14c2b68d 上 `pnpm check:merge`（全量）16 项全过                                                                                    |
