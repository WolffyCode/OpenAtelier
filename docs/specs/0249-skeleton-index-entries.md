# 0249 插件机制骨架：总清单的插件条目和软件条目

> **状态：** 已完成
> **分支：** `feat/skeleton-index-entries`

## 背景

0247（K12）让流水线能发插件的预发布 release，但总清单里 `plugins` 还是 `{}`：装好的软件看不到插件。软件条目也还只有对客户端内核的 `pluginApi`，没有对主机内核的 `hostPluginApi`，算不出插件要求软件第几版（`minApp`）。这份是《插件机制实现方案》块 C 的 K16、第 5 节第 2 处（线 A 的代码，只加不改）。

## 用户场景

1. 流水线发了演示服务 `0.1.0-beta`：重算的总清单里 `plugins["openatelier.demo-service"].beta` 是它的条目，`minApp` 是第一个两边接口级别都够的软件版本。
2. 撤回演示服务 `0.1.0-beta`：条目回到 `0.0.0-beta`；全撤回了，这个插件从 `plugins` 里拿掉，`withdrawn.plugins` 里有记录（0247 已写）。
3. 装着 0.0.1-beta 的测试包读新总清单（带插件条目、软件条目带 `hostPluginApi`）：照常自动更新到新版（验收 31）。
4. 总清单里有一条坏的插件条目：软件照常更新（验收 36 的软件那半）。
5. dry-run 时只有插件要发：总清单照样重算，待发布的插件当已发布的一起算。

## 验收标准

- [x] C1：软件条目只加不改：`app.json`、`app-entry.json`、`package:app --result` 写上 `hostPluginApi`（对主机内核），`pluginApi` 是对客户端内核的；值都取 sdk 的 `PLUGIN_API_LEVELS`。
- [x] C2：重算总清单时每个插件的 beta 条目：已发布、没撤回、版本最高的那条，从它的产物清单附件生成（`pluginEntryDraftOf`），`files.any` 的大小和 sha256 取自 release 附件。
- [x] C3：`minApp` 两级算：同一通道里没撤回的软件版本中，插件要的 `page` 落在 `pluginApi` 范围里、要的 `host` 落在 `hostPluginApi` 范围里的最早一版；没有 `hostPluginApi` 的软件版本装不了要 `host` 的插件。
- [x] C4：`requires.plugins` 照第 2.3 节从同一次重算出来的条目推。
- [x] C5：撤回以后条目回到前一个没撤回的版本，全撤回就整个拿掉。
- [x] C6：dry-run 时待发布的插件当已发布的一起算。
- [x] C7：〔流水线〕验收 30 整条：对着假 GitHub 发两个 demo、重算的总清单有它们的条目、撤回后回退。
- [x] C8：〔打包〕验收 31：缓存的 0.0.1-beta 测试包（连同它那套钥匙）更新到新版；`update-install-e2e.ts` 能接一套现成的钥匙。
- [x] C9：验收 36 的软件那半：总清单里一条坏插件条目，软件照常查到并装上更新。
- [x] C10：`pnpm test:update-install` 跑一遍，结果记进验收记录。

## 设计

1. **软件条目**：`app-info.ts` 写 `pluginApi`（对客户端内核）、`hostPluginApi`（对主机内核），值取 sdk 的 `PLUGIN_API_LEVELS`；`package:app --result` 和 `appEntryOf` 跟着带。`app.json` 解析时 `hostPluginApi` **可缺**、格式号不变：换包以后「上一个版本」是 0249 以前的包，读它的 `app.json` 少这一项就读不出、退不回去（`apps/desktop/src/previous-release.ts`）。打包时这次刚构建的 `app.json` 必须有它（`package-app.ts` 的 `buildWeb`）。
2. **每个插件取哪一版**（`scripts/release/plugin-entries.ts` 的 `readPublishedPlugins`）：已发布、没撤回、beta、版本最高的那条 release；读它的产物清单附件，核 id、版本跟 tag 一致；附件信息 = 包名 + GitHub 给的 `size` 和 `digest`；`publishedAt` 取 release 的 `published_at`。
3. **条目**（`pluginEntriesOf`）：`minApp` 是没撤回的 beta 软件版本里两边都够的最早一版（要 `page` 看 `pluginApi`，要 `host` 看 `hostPluginApi`，范围是 `minLevel ≤ 要的级别 ≤ level`）；`requires.plugins` 用 `entry-draft.ts` 的同一份推法，提供方是这一次算出来的条目（`OfferedPlugin` 表）。命令行 `plugin:entry` 照旧从现成总清单取提供方（`offeredPluginsOf`）。
4. **`composeIndex` 收 `plugins`**：plan 判「线上总清单是不是最新的」也带插件条目，发了插件、撤回了插件都会判要重算。
5. **dry-run**（`scripts/release/pending-release.ts`）：`--pending-plan` 加可选的 `--pending-result`、`--pending-plugins`；待发布的插件照 publish-plugins 用 `checkPlannedPlugins` 全部核过（从 `publishPlannedPlugins` 抽出来，两边同一份），核不过一个都不算、打日志；待发布的版本换掉这个插件已发布的那条。工作流 index 在 dry-run 有插件要发时也跑，下 `signed-plugin-*`。
6. **0.0.1-beta 测试包连钥匙**（`scripts/release/test-packages.ts`）：缓存在 `cacheDir('test-packages/0.0.1-beta')`（权限 700，钥匙 600），没有就在 `e86a25f4` 的临时 worktree 里现打：`pnpm install --ignore-scripts` + 只 rebuild 那时放行的 esbuild、node-pty + `build:vendor` + 先下 Electron（不跑根上的 prepare，免得往共用 `.git` 装钩子、改配置）。`update-install-e2e.ts` 的钥匙改成落在目录里的一套（`writeTestKeys`），第 4 个场景用缓存里那套打新版 beta、签总清单。

## 已定的默认（主对话 2026-12-11 定）

| 默认                                                                                                                               | 理由                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 插件包的 sha256 用 GitHub release 附件自带的 `digest`（`sha256:…`）：`ReleaseStore.list()` 的附件加 `digest`，假 GitHub 上传时现算 | 重算总清单只下小的产物清单，包的 sha256 不在里面；`digest` 由 GitHub 算、开了「不可改 release」以后锁死，不用改 0247 的发布步骤、不多传文件 |
| 某个插件找不到够格的软件版本（`minApp` 算不出）：这次不进总清单、打日志，整份不失败                                                | 跟「坏一条只丢这一条」一致；软件发版不因插件卡住                                                                                            |
| `app-info.ts` 写 `pluginApi = PLUGIN_API_LEVELS.page`、`hostPluginApi = PLUGIN_API_LEVELS.host`                                    | 现在写的是旧的 `PLUGIN_API_LEVEL`（1），K3 要删它；K3、K16 谁后合谁解冲突                                                                   |

实现时按同一个道理定的（送审时报主对话）：

| 默认                                                                                                                | 理由                                                                |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 硬依赖这次没人提供的插件（提供方没发、被撤回完、自己算不出 `minApp`）也不进总清单、打日志；连带的一直丢到没有要丢的 | 跟上表第二行同一个道理；`plugin:entry` 命令行照旧失败               |
| 最高那一版读不出（没有 `digest`、产物清单坏了或写的不是这一版）：这个插件这次不进，不退到更旧的那一版               | 退过去会让人以为没有新版；修好重发就回来                            |
| 附件下载失败（网络）整份失败                                                                                        | 不是这一条坏，下次重算再来，跟软件条目一样                          |
| 条目的 `publishedAt` 取 GitHub release 的 `published_at`                                                            | 每次重算都一样；取「现在」的话每次都跟线上不同，plan 会一直判要重发 |

## 跟方案、设计的出入

1. **`files.any.sha256` 取自 GitHub 附件的 `digest`**：设计第 10.7 节写 index 调 `plugin:entry --manifest <产物清单> --file <附件信息>`，没说附件信息里的 sha256 从哪来。按上表第一行定。
2. **index 不起 `plugin:entry` 子进程**：重算总清单直接调同一份 `pluginEntryDraftOf`（提供方取这一次算出的条目），`plugin:entry` 命令留给本地用。条目只有一种生成法，少一次进程和 JSON 往返。
3. **缓存放 `cacheDir('test-packages/0.0.1-beta')`（默认 `~/.cache/openatelier/…`）**，不是方案第 6.2 节写的 `~/Library/Caches/openatelier-test/0.0.1-beta/`：本机缓存放哪在仓库里只有 `scripts/lib/cache-dir.ts` 一处（门禁凭据、合并后检查、rcodesign 都在那），认 `XDG_CACHE_HOME`。
4. **K12 留下的两条小尾巴随这份消失**：dry-run 只有插件时 index 不跑（C6）；「只发了插件、index 又失败，每个插件留 10 条延后」（plan 判总清单是否最新时带上插件条目以后，重跑会判重算、照常清理），`docs/releasing.md` 那条已删。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1       | `apps/web/src/desktop-bridge.test.ts`：新包两个级别都读得出；0249 以前没有 `hostPluginApi` 的 `app.json` 照样读得出；写了但少一项报字段。`scripts/release/app-release.test.ts`：打包结果带 `hostPluginApi`、少了就不认，软件条目带上它。`pnpm test:update-install` 第 4 个场景里新包的软件条目确有 `hostPluginApi`；第 2 个场景里新包换上后 `previous-release` 读旧包照常 |
| C2       | `scripts/release/plugin-entries.test.ts`「每个插件取哪一版」：取已发布、没撤回、最高的那版，草稿不算；`size`、`sha256` 来自附件 `digest`，`publishedAt` 来自 release；没有 digest、产物清单坏了、写的版本跟 tag 不一样都只丢这个插件。`plugin-release.test.ts` 验收 30：条目 `sha256` 跟下载下来的包现算的一样                                                            |
| C3       | `plugin-entries.test.ts`：只要 `page`、只要 `host`、两边都要的各取最早够的版本，给的顺序打乱也一样；没有 `hostPluginApi` 的版本装不了要 `host` 的插件（哪怕级别 1）；算不出的不进、别的照常；一个软件版本都没有不失败。`release-index.test.ts`：撤回的软件版本不算                                                                                                        |
| C4       | `plugin-entries.test.ts`：演示卡的 `requires.plugins` 指向同一次算出的演示服务；提供方不进时硬依赖它的跟着不进、可选依赖它的照进。`entry-draft.test.ts` 原有用例改收提供方表后照过                                                                                                                                                                                        |
| C5       | `plugin-release.test.ts` 验收 30：撤回演示服务 0.0.1-beta 回到 0.0.0-beta，演示卡的 `minVersion` 跟着回；全撤回演示服务和演示卡都不进，`withdrawn.plugins` 有两版                                                                                                                                                                                                         |
| C6       | `plugin-release.test.ts` dry-run：签好的两个 demo 当已发布算，`publishedAt`、大小、sha256 从包本身来，假 GitHub 上一个动作都没有；演示卡的产物缺了就一个都不算、不失败；只给插件不给 plan 报用法错。`publish-beta.test.ts`：index 的条件、三个下载、三个参数                                                                                                              |
| C7       | `scripts/release/plugin-release.test.ts`「验收 30」：临时仓库里两个 demo 照流水线 plan → 构建 → 签 → 发 → 重算 → 改了再发 → 撤回，全对着假 GitHub                                                                                                                                                                                                                         |
| C8       | `pnpm test:update-install` 第 4 个场景：缓存里没有时在 `e86a25f4` 的临时 worktree 现打 0.0.1-beta（打完 worktree 已移除，`.git/config` 没被改），缓存目录 700、私钥 600；用缓存的钥匙打 0.0.2-beta、签总清单，旧包起来自己查到、点更新、重启并安装，新版报起好                                                                                                            |
| C9       | `scripts/release/update-check-e2e.test.ts`：总清单里有一条 `kind` 不认识的插件条目、软件条目带 `hostPluginApi`，真 host 照常查到、下完、核过（2 条都过，rcodesign 在缓存里没跳过）                                                                                                                                                                                        |
| C10      | `pnpm test:update-install` 2026-12-11 跑一遍（提交 6f50d6ba 加上本次改动），四个场景全过：另一张证书被拒、换上新版、起不来 90 秒后退回、从缓存的 0.0.1-beta 更新到 0.0.2-beta                                                                                                                                                                                             |

单测：`pnpm test scripts/release scripts/plugins apps/web/src/desktop-bridge.test.ts apps/desktop/src/previous-release.test.ts` 341 条全过。
