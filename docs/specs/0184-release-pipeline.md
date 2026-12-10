# 0184 发布流水线

> **状态：** 已完成（真实 GitHub 上的 dry-run 和首发演练等维护者准备好以后由主对话安排，见 docs/releasing.md「第一次推 beta」）
> **分支：** `feat/release-pipeline`

## 背景

第一次 beta 要让装好的应用能自己更新。打包、签名（0224）和钥匙（0229）已经有了，检查和下载（0225）、安装和退回（0226）在另外两条线上做。这一份是中间缺的一段：把 `alpha` 合进 `beta` 并推送以后，CI 在 GitHub 的 macOS 机器上打出签好名的应用，发成一条预发布 release，再从全部已发布的 release 重算一份签了名的总清单，发成仓库里唯一一条正式的 latest release。装好的应用读的就是这份总清单。

现在仓库里没有 `.github/`，`beta` 还停在初始化提交上，也没有任何 tag 和 release。

## 用户场景

1. 维护者把 `alpha` 合进 `beta` 并推送。改到软件的话，二十来分钟后 GitHub 上多一条预发布 `app-v0.3.1-beta`，带 zip 和 `app-entry.json`，同时多一条新的总清单 `index-<n>`，它是 latest。只改了文档的话，流水线在 plan 就结束，什么都不发。
2. 维护者第一次推 `beta` 时，仓库变量 `OA_PUBLISH_ENABLED` 还关着：流水线照样构建、签名、冒烟，生成并签好总清单，但不建任何 release，总清单作为工作流产物留着看。看它过了，打开开关，手动重跑一次才真发布。
3. 上次发到一半就失败了（软件 release 已经发出去，总清单没发）：维护者点一下重跑，plan 认出这一版已经发过，跳过构建和发布，只重算并发一份总清单。
4. 有人在 `beta` 上直接提交了改动，或者算出来的版本号不比已发布的大：plan 直接失败，说清楚原因，不覆盖已经发出去的包。
5. 维护者想看 CI 有没有乱拿钥匙：签名证书只出现在打包那一步，清单私钥只出现在签总清单那一步，别的步骤和 job 都读不到。

## 验收标准

工作流 `.github/workflows/publish-beta.yml`：

- [x] 推到 `beta` 时触发；也能手动触发（`workflow_dispatch`），可选 `dry-run`。
- [x] 四个 job：plan、build、publish、index。顶层不给任何权限；plan、build 只有 `contents: read`，publish、index 有 `contents: write`。
- [x] build、index 在 GitHub 环境 `publish` 里跑；publish 不进这个环境，也不拿任何机密。
- [x] 机密只挂在用到它的那一步的 `env` 上：`OA_MAC_SIGNING_P12`、`OA_MAC_SIGNING_P12_PASSWORD` 只给 build 里打包那一步（空壳版也在这一步签）；`OA_INDEX_SIGNING_KEY` 只给 index 里签总清单那一步。build 的 `pnpm install` 在拿机密那一步之前。
- [x] 整次运行进并发组 `publish-beta` 排队；会改总清单的 index 另进 `openatelier-index`（撤回只进这一个）；都是 `cancel-in-progress: false`。两次运行不会同时建、传、发同一条软件 release（复审必改第 2 条，设计第 5.1 节已由 `d2a4b14f` 原处改）。
- [x] 发布开关：仓库变量 `OA_PUBLISH_ENABLED` 不是 `true`，或者手动触发时选了 `dry-run`，就不建、不改、不删任何 release：总清单签好以后作为工作流产物上传。
- [x] 首发演练用的「index 故意失败」：仓库变量 `OA_REHEARSE_INDEX_FAILURE` 是 `true` 时，index 在签完总清单、发布之前失败。
- [x] build 在 macOS arm64 的机器上跑，时限 45 分钟；要算版本号的 job（plan、build、index）都取完整历史和 tag。
- [x] 第三方 action 都钉到提交号；checkout 都不把令牌留在 `.git/config` 里（`persist-credentials: false`）；拿机密的 build、index 不从缓存恢复依赖。
- [x] 只在软件认的那个仓库（`RELEASE_REPOSITORY`）里跑：别的仓库（比如 fork）里 plan 和后面每一步都直接失败；总清单的 `repository` 也写它。

plan：

- [x] `beta` 上只许有从 `alpha` 合进来的东西：`git rev-list --no-merges HEAD ^<alpha>` 非空，或者 `beta` 的树跟合进来的那个 alpha 提交不一样，都失败。
- [x] 版本号用 `versions.ts` 算到合进来的那个 alpha 提交（`versionCommitOf`、`computeVersion`），不另写算法。
- [x] 构建算的提交（`app.json`、打包结果、软件条目的 `commit`）在 beta 上也是合进来的那个 alpha 提交，跟版本号、tag 的目标、变更记录是同一个；publish 核打包结果的版本和提交跟 plan 一致。
- [x] 版本门禁，跟已发布的软件 release 比（撤回过的也算已发布）：
  - 没发过、或者比已发布的最高版本大：构建、发布、重算总清单；
  - 跟已发布的某一版一样，而且那一版的提交是这次 alpha 提交的祖先（或者就是它），附件齐全：软件没改。总清单不是最新的就只重算总清单，是最新的就到此为止；
  - 其余情况（版本更小；一样但提交不是祖先；一样但附件不齐）：失败。
- [x] 「总清单是不是最新的」：拿线上最新那份总清单，跟按全部已发布 release 重算的结果比，不比 `sequence` 和 `generatedAt`。没有总清单、签名核不过（比如刚换过钥匙）、内容不一样，都算不是最新的。
- [x] `changes` 取 `computeVersion` 给的、比「上一个 beta」新的那些，最新的在前，最多 50 条。「上一个 beta」是已发布、没撤回的 beta 版本里最高的那个；一个都没有时，从起点标签起全部算上（仍然最多 50 条）。

build：

- [x] `pnpm package:app` 打正式包，`pnpm package:app --empty-shell` 打空壳版只冒烟；两个都在拿证书的那一步里。打包结果用新加的 `--result <文件>` 写成一行 JSON：格式号、版本、通道、提交号、最低系统版本、插件接口级别、数据格式号，以及 zip 的路径、文件名、大小、sha256。流水线从这里拿，不另外去找产物、不另写最低系统版本。
- [x] 打包结果和 zip 作为工作流产物交给 publish；空壳版的不交。publish 按文件名在打包结果旁边找 zip，核大小和 sha256 跟打包时一样。
- [x] 新机器上 Electron 的二进制还没下过时先下好（electron 包的安装脚本没放行，二进制是第一次用时才下）：工作流在拿证书之前单独一步下；打包脚本里照样核一遍。

publish（开关关着时跳过）：

- [x] 同名的软件草稿（上次 publish 做到一半留下的）先删掉。删草稿只删 release，不带 `--cleanup-tag`（草稿还没有 tag）；删已发布的连 tag 一起删。
- [x] 生成 `app-entry.json`（`publishedAt` 是这一刻）→ 建草稿预发布 `app-v<版本>`，目标是合进来的那个 alpha 提交 → 传 zip 和 `app-entry.json` → 再发布。附件传齐以后才发布。

index：

- [x] 按全部已发布的 release 重算总清单：软件条目来自每条软件 release 里的 `app-entry.json`，取没撤回的 beta 版本里最高的那条，一个都没有就是 `null`；`release` 通道是 `null`；`plugins` 是 `{}`；`withdrawn.app` 来自 `withdrawn/<tag>` 附注 tag（原因是 tag 的说明，时间是打 tag 的时间）。`sequence` 是现存 `index-<n>` 里最大的 n 加 1。dry-run 时把这次构建的那一版当作已发布的一起算。
- [x] `app-entry.json` 不合 schema、写的版本或 tag 跟 release 对不上、`withdrawn/` 指向的不是软件 release：都失败，不悄悄跳过。
- [x] 签名用 `@openatelier/host-core/release-signing` 的 `signIndex`，私钥只从 `OA_INDEX_SIGNING_KEY` 来；签好后用 `readSignedIndex` 和 `signing.json` 里那一把公钥（0232：只有一把、没有备用）核一遍，核不过就失败。
- [x] 发布：先删掉 `index-*` 草稿，再建草稿 `index-<sequence>`（正式、不是预发布），目标是 `beta` 当前的提交，传 `index.json`、`index.json.sig`，然后发布并显式设成 latest。正文写各通道的最新版本、下载链接、第一次安装怎么放行，以及换包到一半断了怎么恢复（设计第 8.6 节；最后这条是后来 `fix/index-release-notes` 补的）。
- [x] 发完自检：请求 `releases/latest/download/index.json`、不跟跳转，跳到的 tag 必须是刚发的 `index-<sequence>`；再下载下来，字节必须跟刚签的一样。不对就失败，不清理旧清单。
- [x] 清理：总清单 release 只留最近 10 条，多的先删 release 再删 tag。软件 release 不清。

文档：

- [x] `docs/releasing.md` 加「发布流水线」一节：什么时候跑、四个 job、发布开关、门禁、失败了怎么重跑（要 Re-run all jobs）、首发流程和演练清单。

## 设计

不动公开接口。用的是 0225 共享接口里的 `@openatelier/protocol`（总清单、软件条目、签名文件的 schema）和 `@openatelier/host-core/release-signing`（签、核）。

- **跟 GitHub 打交道只经过一层薄接口**（`scripts/release/github-releases.ts`）：列出 release、下载附件、建草稿、传附件、发布、设 latest、删 release、删 tag。实现是 `gh`，用工作流自带的 `GITHUB_TOKEN`。测试换成假实现，改的是 testkit `fakeGitHubReleases()` 里那份内存 release 模型；同一个模型的下载服务照 GitHub 的样子出 302，所以「发完请求 latest 看跳到哪」的自检能在测试里真跑一遍。
- **总清单是算出来的，不是改出来的**：plan 判断「是不是最新的」、index 生成，用的是同一个函数，输入只有已发布的 release 和 `withdrawn/` tag。并发组顶掉、重跑、发到一半失败，下一次都会整份补上。
- **门禁比设计第 5.2 节多认一种情况**：只改了文档的合并进 `beta`，版本号不变、提交变了。照原文「版本一样但提交不同」会失败；实际是「软件没改」，所以门禁看的是「已发布那一版的提交是不是这次的祖先」。原文的「发到一半只补 index」是它的一种情况。
- **plan 不因为总清单核不过而失败**：钥匙整套重新生成以后（0232：丢了或泄露了只能这样），线上旧清单就核不过，这时正该用新钥匙重签一份。核不过只当「不是最新的」；新清单的序号从 `index-<n>` 的 tag 算，不从清单内容算，所以核不过也不会退号。
- **`app-entry.json` 在 publish 生成**：`publishedAt` 在 build 时还不知道；开了「不可改 release」以后附件一发布就锁死，没法回头补。dry-run 时 index 用同一个函数现生成一份。
- **`minApp` 不在这一份做**：第一次 beta 的 `plugins` 是 `{}`，现在写出来只有测试会用，就是没人用的代码。等插件开始发布、有插件条目时一起做；软件条目照样写 `pluginApi`，那时从软件 release 的历史算。
- **签名证书挂在整条 `pnpm package:app` 那一步**：签名在打包脚本里面，拆不出来；冒烟起应用时用的是干净的环境，应用读不到证书。
- **构建算的提交改成合进来的 alpha 提交**（`versions.ts` 的 `buildCommitOf`，取代原来的 `headCommitOf`）：原来 beta 上 `app.json` 写的是 beta 的合并提交，tag 和变更记录说的是 alpha 提交，同一版有两个提交号。alpha 和功能分支上两者本来就一样，本机行为不变。
- **机密的名字只写一处**：用 0232 的 `SIGNING_SECRETS`，工作流的结构单测也按它核。
- 这几处跟设计第 5 节原文不同的地方（门禁、上一个 beta、撤回记号归这一份、`app-entry.json` 在 publish 生成、提交号），设计负责人 `d2a4b14f` 已同意并在设计里原处改了。
- **信任边界**：能往 `beta` 推、能改工作流的人，能拿走 `publish` 环境里的两把钥匙。这一份能做的只是把机密收到最少的步骤上、让 `publish` 环境只许 `beta` 用；分支保护、环境设置是维护者在 GitHub 上做的对外操作，写在 `docs/releasing.md` 的首发流程里。
- **考虑过没选**：①用 `softprops/action-gh-release` 这类 action 发 release：多一个第三方依赖拿写权限，「先草稿、传齐、再发布、显式 latest」还是得自己控制；②总清单增量改：并发组会顶掉在等的运行，增量改会丢东西。

### 复审意见怎么处理的

审核员 `acd58f30`（2026-12-10）：两条必改都改了（删草稿不带 `--cleanup-tag`；整次运行进并发组）。建议里采纳的：checkout 不留令牌、拿证书之前先下 Electron、拿机密的 job 不用缓存、「失败了怎么办」写明 Re-run all jobs、首发流程补齐和演练清单、撤回原因不带签名 tag 的 PGP 签名、常量和 git 帮手只写一份、打包结果去掉没人读的 `channel`。没改的：

- **序号撞上已删掉的不可改 release 的名字**：GitHub 不提供「哪些名字已经作废」的查询，删掉的 release 连 tag 也没了，流水线看不到。流水线自己清理时只删最旧的、最新的一直在，所以只在有人手动删最新那份时才会撞；`docs/releasing.md` 写明了别这么做。
- **`signing-keys.ts` 里的 `JSON_INDENT`**：那个文件归 0232，跟这一份同时在改，不去碰它，等它合进来以后一起收。

### 新增依赖

- **`yaml`**（根 `devDependencies`，`^2.9.1`，锁文件里已有的那个版本）：单测按结构读 `publish-beta.yml`，钉住触发条件、权限、环境、并发组、机密挂在哪一步。不加的话只能把工作流写成 JSON 语法，人没法读。它没有安装脚本，不用放进 `allowBuilds`。
- 发布脚本还用到 `@openatelier/protocol`（总清单、软件条目的 schema 和 `RELEASE_REPOSITORY`），根上的这个工作区依赖由 0232 加了，这一份不再加。

## 验收记录

| 验收标准                   | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 触发                       | `scripts/release/publish-beta.test.ts`「推到 beta 时跑；也能手动跑，可选 dry-run」                                                                                                                                                                                                                                                                                                           |
| 四个 job 和权限            | `scripts/release/publish-beta.test.ts`「顶层不给权限；plan、build 只读，publish、index 能写」                                                                                                                                                                                                                                                                                                |
| publish 环境               | `scripts/release/publish-beta.test.ts`「只有 build、index 进 publish 环境」「只有 plan 判定要发时才构建；开关开着才发布软件」（publish 不进环境）                                                                                                                                                                                                                                            |
| 机密只挂那一步             | `scripts/release/publish-beta.test.ts`「签名证书只给 build 的打包那一步，清单私钥只给 index 的签名那一步」（扫遍整个工作流里每一处 `secrets.`）、「拿机密的步骤只放在 env 上」「build 先装依赖、再拿证书」                                                                                                                                                                                   |
| 并发组                     | `scripts/release/publish-beta.test.ts`「整次运行进并发组 publish-beta 排队；改总清单的 index 另进 openatelier-index……」                                                                                                                                                                                                                                                                      |
| 发布开关                   | `scripts/release/publish-beta.test.ts`「开关和 dry-run 只交给 plan，由它算出 is-publishing」「开关开着才发布总清单，关着就把签好的总清单留成工作流产物」；`scripts/release/pipeline-environment.test.ts`「开关 … dry-run … 发布 …」六种组合；`publish-app.ts` 读 plan，开关关着时直接失败（代码核对）；`publish-index.ts` 后来在 0228 改成不读 plan（撤回也用它），开关只由工作流的 `if:` 管 |
| 首发演练                   | `scripts/release/publish-beta.test.ts`「首发演练：仓库变量打开时，在签完之后、发布总清单之前失败」；重跑时只补总清单：`scripts/release/index-release.test.ts`「发到一半失败……重跑时先删草稿」、`scripts/release/release-plan.test.ts`「只改了文档的合并进 beta……」（同一条「软件没改、总清单不是最新」的路）                                                                                 |
| build 的机器和完整历史     | `scripts/release/publish-beta.test.ts`「build 在 macOS arm64 上跑，时限 45 分钟」「要算版本号、读撤回记号的 job 取完整历史和 tag」                                                                                                                                                                                                                                                           |
| action 钉提交号            | `scripts/release/publish-beta.test.ts`「第三方 action 都钉到提交号」「checkout 都不把令牌留在 .git/config 里……」「拿机密的 job 不从缓存恢复依赖」；提交号是 2026-12-10 用 `gh api` 查的各 action 最新 release                                                                                                                                                                                |
| 只在 RELEASE_REPOSITORY 跑 | `scripts/release/pipeline-environment.test.ts`「只在软件认的那个仓库里跑……」；每个脚本都经 `releaseRepository()` 拿仓库（代码核对）                                                                                                                                                                                                                                                          |
| beta 只有 alpha 的东西     | `scripts/release/release-plan.test.ts`「beta 上有自己的提交，或者合并时夹带了改动：失败」「不在 beta 上：失败」                                                                                                                                                                                                                                                                              |
| 版本号用 versions.ts       | `scripts/release/release-plan.test.ts`「第一次发布：版本号按合进来的 alpha 提交算……」                                                                                                                                                                                                                                                                                                        |
| 构建算的提交               | `scripts/release/versions.test.ts`「alpha 合了开发需求和修复以后不快进合进 beta……」（`buildCommitOf` 是 alpha 提交，不是 beta 的合并提交）；`scripts/release/app-release.test.ts`「打出来的不是 plan 要发的那一版、或者不是在那个 alpha 提交上打的：失败」                                                                                                                                   |
| 版本门禁                   | `scripts/release/release-plan.test.ts`「没发过、或者比已发布的最高版本大：发」「一样、那一版的提交是这次的祖先、附件齐：软件没改」「比已发布的小、一样但提交不是祖先、一样但附件不齐：失败」                                                                                                                                                                                                 |
| 总清单是不是最新的         | `scripts/release/release-plan.test.ts`「只改了文档的合并进 beta……」「总清单的签名核不过（钥匙重新生成过）：只补总清单，不失败」；`scripts/release/release-index.test.ts`「比内容时不看序号和生成时间、不看键的顺序」「读 n 最大的那份并核签名……」                                                                                                                                            |
| changes                    | `scripts/release/release-plan.test.ts`「只列比上一个 beta 新的……」「没有上一个 beta 就全列，最多 50 条」「变更记录只列上一个没撤回的 beta 之后的」                                                                                                                                                                                                                                           |
| 打包和 --result            | `scripts/release/publish-beta.test.ts`「空壳版跟正式包在同一步签，只冒烟不上传」；`scripts/release/app-release.test.ts`「写下的读得回来……」「格式不对就失败」；本机跑了一遍 `pnpm package:app --result`（见下面「本机打包」）                                                                                                                                                                |
| 产物交给 publish、核 zip   | `scripts/release/app-release.test.ts`「写下的读得回来；zip 按文件名在结果旁边找，核大小和 sha256」（传坏了就失败）                                                                                                                                                                                                                                                                           |
| Electron 二进制            | `scripts/release/publish-beta.test.ts`「build 先装依赖、下好 Electron，再拿证书……」；本机打包那一遍走的就是 `electronDistDirectory()`；新机器上「require 一次就会下」是读 electron 包的 `index.js` 确认的（二进制缺了它会调 `install.js` 下载），CI 上的第一次 dry-run 是实证（`docs/releasing.md` 演练清单第一项）                                                                          |
| 删同名草稿                 | `scripts/release/app-release.test.ts`「上次做到一半留下的同名草稿（还没有 tag）照样删得掉；已经发布过的不覆盖」（走 `removeDraft`，核了草稿没有 tag）；`scripts/release/index-release.test.ts` 删 `index-*` 草稿也走 `removeDraft`、清理旧清单走 `removePublished`；`gh release delete` 不带 `--cleanup-tag` 时不碰 tag，是审核员对照 cli/cli 源码核的                                       |
| 建草稿、传齐、再发布       | `scripts/release/app-release.test.ts`「先建草稿预发布、传齐 zip 和 app-entry.json、再发布；不当 latest」（核先后顺序、目标提交、`publishedAt`）；`scripts/release/app-release.test.ts`「版本、tag、变更来自 plan，其余来自打包结果，合 schema」                                                                                                                                              |
| 重算总清单                 | `scripts/release/release-index.test.ts`「beta 取没撤回的里面版本最高的……」「撤回的版本不推荐……全撤回了 beta 是 null」「撤回记号」；`scripts/release/index-release.test.ts`「读全部已发布的软件 release 和撤回记号，序号取下一个」「dry-run：还没发布的这一版当作已发布的一起算」；`scripts/release/release-index.test.ts`「序号是现存 index-<n>（含草稿）里最大的加 1」                      |
| 对不上就失败               | `scripts/release/release-index.test.ts`「附件缺了、格式不对、写的版本跟 tag 对不上：失败」「撤回记号指向的不是已发布的软件 release：失败」                                                                                                                                                                                                                                                   |
| 签名                       | 签和核都是 `@openatelier/host-core/release-signing`（它的单测在 0225/0232）；`sign-index.ts` 签完用 `signing.json` 的公钥自己核一遍（代码核对：仓库里还没有正式的 `signing.json`，脚本没法在本机跑，第一次 dry-run 时实证）；核不过的样子见 `scripts/release/release-index.test.ts`「……签名核不过，都给原因」                                                                                |
| 发布总清单                 | `scripts/release/index-release.test.ts`「删掉上次留下的草稿，建草稿、传齐两个附件、发布并设成 latest……」（核先后顺序、不是预发布、目标是 beta 的提交）；「这个序号已经发布过：不覆盖」                                                                                                                                                                                                       |
| 自检                       | `scripts/release/index-release.test.ts`同一条：latest 经假 GitHub 的 302 跳到 `index-13`、下下来的字节跟签的一样、假 GitHub 记到了这次下载；「latest 没跳到刚发的那条：自检失败，不清理旧的」                                                                                                                                                                                                |
| 清理                       | `scripts/release/index-release.test.ts`「删掉上次留下的草稿……旧的只留 10 条」：12 条里删掉最旧的两条，release 和 tag 都删了；软件 release 没动                                                                                                                                                                                                                                               |
| 文档                       | `docs/releasing.md` 的「发布流水线」「第一次推 beta」和打包选项表里的 `--result`；`docs/development.md` 的「分支和发布」指过去                                                                                                                                                                                                                                                               |

本机打包：在分支 `842bfd21` 上没给证书跑了一遍 `pnpm package:app --out <临时目录> --result <临时目录>/result.json`（ad-hoc 的 alpha 包）：经 `electronDistDirectory()` 拿到 Electron、打包检查全过、冒烟过，zip 209.6 MB；`result.json` 是一行 JSON，`version` `0.0.0-alpha+842bfd21`、`commit` `842bfd21`、`platform` `darwin-arm64`、`minimumOS` `13.0`，`readPackageResult` 读得回来，`zipBesideResult` 按文件名找到 zip、大小和 sha256 都对上。

静态检查和单测：`pnpm check:quick` 在分支上跑（结果见批次报告）；`scripts/release/` 下 12 个测试文件全过。
