# 0228 撤回流程

> **状态：** 已完成（真实 GitHub 上的撤回演练等首发以后由主对话安排）
> **分支：** `feat/release-withdraw`

## 背景

发出去的 beta 有问题时，要能撤下来：还没装的不再被推荐，已经下好、还没装的不装，已经装上的人看到「这个版本已撤回：原因」，可以回到上一个版本。开了「不可改 release」以后，发出去的 release 改不了附件，也不该删（版本号就作废了），所以撤回不动 release 本身，只在 git 里打一个记号，再重算总清单。

0184 的流水线已经会读记号：总清单从已发布的 release 和 `withdrawn/<tag>` 附注 tag 整份重算，撤回的版本不推荐，记进 `withdrawn.app`。这一份补上打记号、重算、补发这一条手动流程。软件那头怎么提示，状态由 0225 的检查器填（`appUpdate` 话题的 `notice`、`withdrawnCurrent`），界面是 0227 的，这一份不另写。

## 用户场景

1. 维护者发现 `0.3.1-beta` 启动时会把画布清空。在 Actions 页面手动跑「withdraw」，填 tag `app-v0.3.1-beta` 和原因「启动时会把画布清空」。几分钟后，总清单里 beta 回到 `0.3.0-beta`，`withdrawn.app` 里有这一版和原因；GitHub 上这条 release 的标题前面多了「（已撤回）」。
2. 装着 `0.3.1-beta` 的人下次检查时，浮岛提示「这个版本已撤回：启动时会把画布清空」，带「回到上一个版本」（0225、0227）。
3. beta 的版本全被撤回：总清单里 `app.beta` 是 `null`，没装的人看到「已是最新」。
4. 撤错了：维护者跑一次「撤回的撤回」，记号和标题前缀去掉，总清单恢复。
5. 撤回和一次发布撞在一起：两边改总清单的那一步排队，不会同时改；撤回跑完再补触发一次发布，保证 `beta` 最新的提交已经发出去。

## 验收标准

工作流 `.github/workflows/withdraw.yml`：

- [x] 只能手动触发（`workflow_dispatch`），输入 tag、原因、`undo`（撤回的撤回）；只在 `beta` 上、发布开关开着时跑：三个 job 都有分支的 `if:`，打记号那一步的脚本再核开关，后两步的 `if:` 也核开关。
- [x] 三个 job：
  - 记号：不进任何并发组，`contents: write`，不进 `publish` 环境、不拿机密；
  - 重算总清单：进并发组 `openatelier-index`（跟发布共用），`cancel-in-progress: false`，在 `publish` 环境里，跟发布流水线的 index 是同一段脚本（`release:build-index`、`release:sign-index`、`release:publish-index`），清单私钥只挂在签名那一步；
  - 补发：`actions: write`，不检出代码，触发一次 `publish-beta.yml`（`--ref beta`）。
- [x] 输入经环境变量交给脚本，不拼进命令；写成 `--选项=值`，以「-」开头的原因也是值。
- [x] checkout 不留令牌、取完整的 tag；第三方 action 都钉提交号；顶层不给权限；拿机密的 job 不用缓存。结构由单测钉住。

打记号（`pnpm release:withdraw`）：

- [x] 只认已发布的软件 release 的 tag；草稿、总清单、不存在的 tag、不是软件的 tag 都失败。
- [x] 原因不能为空，去掉首尾空白；只取一行。
- [x] 已经用别的原因撤回过就失败，不覆盖；原因一样（上次做到一半）就不再打记号，只补没做完的。
- [x] 打的是附注 tag `withdrawn/<tag>`，说明就是原因，指向那条 release 的目标提交，打 tag 的时间是这一刻、到秒（GitHub 文档写的格式）；经 GitHub API 建（先建 tag 对象、再建 ref），不在检出里留凭据。先打记号、后改标题：记号是唯一的依据。
- [x] release 标题前加「（已撤回）」，已经有就不重复加。

撤回的撤回：

- [x] `undo` 输入：删掉 `withdrawn/<tag>`、标题去掉「（已撤回）」，照样重算、补发。没撤回过（没有记号、标题也没有前缀）就失败；记号已经删了、标题还带前缀（上次做到一半）就只改标题。

总清单：

- [x] 撤回以后重算：beta 回到上一个没撤回的版本，`withdrawn.app` 里有这一版、原因和时间；全撤回时 `app.beta` 是 `null`。用 0184 的重算脚本加假 GitHub 端到端核。

文档：

- [x] `docs/releasing.md` 加「撤回」一节：什么时候撤、能照着敲的 `gh workflow run withdraw.yml …`（撤回和撤回的撤回各一条）、软件那头会看到什么、失败了怎么重跑（Re-run failed jobs）、撤错了怎么办。
- [x] 发布流水线 dry-run 的 index 不进 `openatelier-index`，不会顶掉在等的撤回重算。
- [x] `docs/releasing.md` 的「撤回」一节附上演练清单：只有在真 GitHub 上撤回才能验的 10 项，首发以后照它勾。

## 设计

不动公开接口。

- **记号放在并发组外**（设计第 10 节）：GitHub 的并发组只留一个在等，后来的会顶掉还在等的。记号要是跟重算放在同一个 job 里排队，被顶掉就连记号都没打上，这次撤回等于没做；先在组外打好，哪怕重算被顶掉，下一次任何人重算总清单都会读到它。
- **跑完补触发一次发布**：重算排队时可能顶掉一个正在等的发布运行，补一次，保证 `beta` 最新的提交已经发出去；没东西要发时它在 plan 就结束。
- **软件里不另写撤回逻辑**：`appUpdate` 话题已经有 `notice` 和 `withdrawnCurrent`，检查器（0225）读总清单的 `withdrawn` 填它们，浮岛（0227）显示。这一份只保证总清单里撤回记得对。
- **软件那头的端到端归 0225**（线 A 定）：总清单带 `withdrawn` 时，已下好的那一版删掉、写 `notice`；正在用的那一版写 `withdrawnCurrent`。这一份只证明服务端那半：撤回以后总清单记得对。
- **撤回的撤回用 `undo` 输入**（线 A 定）：重算要用 `publish` 环境里的清单私钥，本机没有，手动做也得跑工作流；放在同一个工作流里，跟撤回守同一套规矩。
- **记号经 GitHub API 打**：检出不留令牌（0184 复审定的），`git push` 用不了；而且打记号的 job 要装依赖，令牌留在 `.git/config` 里，依赖的安装脚本就读得到。API 的做法：`POST git/tags`（tag、说明、指向的提交、打 tag 的人和时间）再 `POST git/refs`；删是 `DELETE git/refs/tags/<名字>`。tag 记在 GitHub Actions 机器人名下。
- **失败了用「Re-run failed jobs」**（审核员 `a7ecbca9` 指出）：撤回的撤回第一步已经删了记号、改了标题，要是从头重跑，第一步找不到记号也找不到标题前缀，会报「没有撤回过」，后面的重算就跑不到。所以文档写的是「Re-run failed jobs」，只重跑失败的和它后面的。第一步自己失败时重跑它也补得上：撤回时，记号已经在、原因一样就不再打，只补标题；撤回的撤回时，记号已经删了、标题还带前缀，就只改标题。「什么都没有也成功」不做：没撤回过就失败，能挡住填错 tag。
- **三个 job 都核分支，后两步还核开关**：打记号是 job 级 `if: github.ref == 'refs/heads/beta'`（脚本里再核开关），重算和补发是 `if: github.ref == 'refs/heads/beta' && vars.OA_PUBLISH_ENABLED == 'true'`，关掉开关以后对它们点重跑也发不出去。
- **打 tag 的时间到秒**：GitHub REST（Create a tag object）写的格式是 `YYYY-MM-DDTHH:MM:SSZ`，`toISOString()` 带毫秒，去掉。
- **输入写成 `--选项=值`**：原因、tag 以「-」开头时，`--reason "$REASON"` 会被 parseArgs 当成选项报错；写成 `--reason="$REASON"` 就是值。
- **发布流水线的 dry-run 不进 `openatelier-index`**（0184 的工作流，审核员建议）：并发组只留一个在等，dry-run 的 index 会顶掉一个在等的撤回重算，那次撤回就要等下一次真发布才进总清单。dry-run 不发布总清单，用不着排在这个组里，组名按 `is-publishing` 算。
- **`listReleasesWithGh`、`createAnnotatedTagWithGh` 留着单独的函数**（审核员建议放回去，没改）：`ghReleaseStore` 里放不下（函数最多 60 行的门禁），这两段又各自是一个完整的动作（列全部 release、建一个附注 tag 要两次 API 调用），比别的拆法清楚。
- **0184 的两个脚本改成不要 plan**：`release:build-index` 只在 dry-run 给待发布那一版时才要 `--pending-plan` 和 `--pending-result`；`release:publish-index` 不再读 plan，开关由工作流的 `if:` 管（0184 的结构测试钉住）。这样撤回能直接用同一段脚本。
- **假 GitHub 加了 release 标题**（线 A 同意由这一份加）：`FakeReleaseInput.title`（不给是空串，跟真 GitHub 的 `name` 一样）、`FakeReleaseView.title`、`setReleaseTitle`（草稿和已发布的都能改）。测试里撤回记号打在一个本地的测试仓库里，读的一方（`readWithdrawals`）看到的跟真流水线检出以后一样。

## 验收记录

| 验收标准                           | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 手动触发、只在 beta 和开关开着时跑 | `scripts/release/withdraw.test.ts`「只能手动触发，输入 tag、原因、撤回的撤回」「只有重算进 publish 环境；先记号、再重算、再补发」（核后两步的 job 级 `if:`）；`withdraw.ts` 核 `GITHUB_REF_NAME` 是 beta、发布开关开着（代码核对），重算那一步还受 `publish` 环境只许 beta 的限制                                                                                                                                                   |
| 三个 job、权限、环境、并发组       | `scripts/release/withdraw.test.ts`「顶层不给权限……」「只有重算进 publish 环境；先记号、再重算、再补发」「记号在并发组外；重算跟发布共用 openatelier-index……」「重算跟发布流水线的 index 是同一段脚本」「补发：在 beta 上触发一次 publish-beta」                                                                                                                                                                                     |
| 机密、输入、checkout、action       | `scripts/release/withdraw.test.ts`「清单私钥只挂在签总清单那一步」「打记号：输入经环境变量交给脚本，不拼进命令……」（核 `--tag="$TAG"`、`--reason="$REASON"`）「checkout 不留令牌、要完整的 tag……」；本机 `parseArgs` 试过 `--reason=-崩溃 --undo` 解析成原因、不是选项                                                                                                                                                              |
| 只认已发布的软件 release           | `scripts/release/withdrawal.test.ts`「不是软件的 tag、没有这条 release、还是草稿：失败，什么都不动」                                                                                                                                                                                                                                                                                                                                |
| 原因                               | `scripts/release/withdrawal.test.ts`「原因 ""」「原因 " "」「原因 "第一行\n第二行"」；首尾空白去掉见「先打附注 tag……」                                                                                                                                                                                                                                                                                                              |
| 不覆盖、能重跑                     | `scripts/release/withdrawal.test.ts`「已经用别的原因撤回过：失败，不覆盖原来的原因」「改标题那一步失败：重跑同一个原因时不再打记号，只补标题」「打记号失败：标题不改……」                                                                                                                                                                                                                                                            |
| 附注 tag 和标题                    | `scripts/release/withdrawal.test.ts`「先打附注 tag withdrawn/<tag>（说明是原因、指向 release 的目标提交），再给标题加「（已撤回）」」（核先后顺序、指向的提交、传给 GitHub 的时间到秒不带毫秒、读回来的原因和时间）、「标题已经带「（已撤回）」：不重复加」；`gh api` 的参数对照 GitHub REST 的 Create a tag object、Create a reference、Delete a reference 和 `gh api` 的 `key[subkey]=value` 写法（代码核对，第一次真撤回时实证） |
| dry-run 不进撤回的并发组           | `scripts/release/publish-beta.test.ts`「整次运行进并发组 publish-beta 排队；真发布时 index 另进 openatelier-index（跟撤回共用），dry-run 的不进……」                                                                                                                                                                                                                                                                                 |
| 撤回的撤回                         | `scripts/release/withdrawal.test.ts`「删掉记号、标题去掉「（已撤回）」，重算以后恢复」「记号已经删了、标题还带着「（已撤回）」……重跑只改标题」「没撤回过：失败，什么都不动」                                                                                                                                                                                                                                                        |
| 总清单                             | `scripts/release/withdrawal.test.ts`「撤回以后重算：beta 回到上一个没撤回的版本，withdrawn.app 里有它；全撤回时是 null」（0184 的 `composeCurrentIndex` 加假 GitHub）                                                                                                                                                                                                                                                               |
| 假 GitHub 的标题                   | `packages/testkit/src/node/fake-github-releases.test.ts`「标题：不给是空串；草稿和发布以后都能改……」                                                                                                                                                                                                                                                                                                                                |
| 0184 两个脚本不要 plan             | `scripts/release/publish-beta.test.ts`「dry-run 时把这次的 plan 和打包结果下到同一个目录，当作待发布的那一版交给重算」（两个下载的 `if:`、落到同一个目录、build-index 那一行的参数）和「开关开着才发布总清单……」                                                                                                                                                                                                                    |
| 文档                               | `docs/releasing.md` 的「撤回」一节（失败了用「Re-run failed jobs」、三步都只在 beta 上跑）和「撤回演练清单」                                                                                                                                                                                                                                                                                                                        |

静态检查和单测：`pnpm check:quick` 在分支上跑（结果见批次报告）。
