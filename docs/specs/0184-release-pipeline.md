# 0184 发布流水线

> **状态：** 进行中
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

- [ ] 推到 `beta` 时触发；也能手动触发（`workflow_dispatch`），可选 `dry-run`。
- [ ] 四个 job：plan、build、publish、index。顶层不给任何权限；plan、build 只有 `contents: read`，publish、index 有 `contents: write`。
- [ ] build、index 在 GitHub 环境 `publish` 里跑；publish 不进这个环境，也不拿任何机密。
- [ ] 机密只挂在用到它的那一步的 `env` 上：`OA_MAC_SIGNING_P12`、`OA_MAC_SIGNING_P12_PASSWORD` 只给 build 里打包那一步（空壳版也在这一步签）；`OA_INDEX_SIGNING_KEY` 只给 index 里签总清单那一步。build 的 `pnpm install` 在拿机密那一步之前。
- [ ] index 进并发组 `openatelier-index`，`cancel-in-progress: false`；别的 job 不进。
- [ ] 发布开关：仓库变量 `OA_PUBLISH_ENABLED` 不是 `true`，或者手动触发时选了 `dry-run`，就不建、不改、不删任何 release：总清单签好以后作为工作流产物上传。
- [ ] 首发演练用的「index 故意失败」：仓库变量 `OA_REHEARSE_INDEX_FAILURE` 是 `true` 时，index 在签完总清单、发布之前失败。
- [ ] build 在 macOS arm64 的机器上跑，时限 45 分钟；要算版本号的 job（plan、build、index）都取完整历史和 tag。
- [ ] 第三方 action 都钉到提交号。
- [ ] 只在软件认的那个仓库（`RELEASE_REPOSITORY`）里跑：别的仓库（比如 fork）里 plan 和后面每一步都直接失败；总清单的 `repository` 也写它。

plan：

- [ ] `beta` 上只许有从 `alpha` 合进来的东西：`git rev-list --no-merges HEAD ^<alpha>` 非空，或者 `beta` 的树跟合进来的那个 alpha 提交不一样，都失败。
- [ ] 版本号用 `versions.ts` 算到合进来的那个 alpha 提交（`versionCommitOf`、`computeVersion`），不另写算法。
- [ ] 构建算的提交（`app.json`、打包结果、软件条目的 `commit`）在 beta 上也是合进来的那个 alpha 提交，跟版本号、tag 的目标、变更记录是同一个；publish 核打包结果的版本和提交跟 plan 一致。
- [ ] 版本门禁，跟已发布的软件 release 比（撤回过的也算已发布）：
  - 没发过、或者比已发布的最高版本大：构建、发布、重算总清单；
  - 跟已发布的某一版一样，而且那一版的提交是这次 alpha 提交的祖先（或者就是它），附件齐全：软件没改。总清单不是最新的就只重算总清单，是最新的就到此为止；
  - 其余情况（版本更小；一样但提交不是祖先；一样但附件不齐）：失败。
- [ ] 「总清单是不是最新的」：拿线上最新那份总清单，跟按全部已发布 release 重算的结果比，不比 `sequence` 和 `generatedAt`。没有总清单、签名核不过（比如刚换过钥匙）、内容不一样，都算不是最新的。
- [ ] `changes` 取 `computeVersion` 给的、比「上一个 beta」新的那些，最新的在前，最多 50 条。「上一个 beta」是已发布、没撤回的 beta 版本里最高的那个；一个都没有时，从起点标签起全部算上（仍然最多 50 条）。

build：

- [ ] `pnpm package:app` 打正式包，`pnpm package:app --empty-shell` 打空壳版只冒烟；两个都在拿证书的那一步里。打包结果用新加的 `--result <文件>` 写成一行 JSON：格式号、版本、通道、提交号、最低系统版本、插件接口级别、数据格式号，以及 zip 的路径、文件名、大小、sha256。流水线从这里拿，不另外去找产物、不另写最低系统版本。
- [ ] 打包结果和 zip 作为工作流产物交给 publish；空壳版的不交。publish 按文件名在打包结果旁边找 zip，核大小和 sha256 跟打包时一样。
- [ ] 新机器上 Electron 的二进制还没下过时，打包先把它下好（electron 包的安装脚本没放行，二进制是第一次用时才下）。

publish（开关关着时跳过）：

- [ ] 同名的软件草稿（上次 publish 做到一半留下的）先删掉。
- [ ] 生成 `app-entry.json`（`publishedAt` 是这一刻）→ 建草稿预发布 `app-v<版本>`，目标是合进来的那个 alpha 提交 → 传 zip 和 `app-entry.json` → 再发布。附件传齐以后才发布。

index：

- [ ] 按全部已发布的 release 重算总清单：软件条目来自每条软件 release 里的 `app-entry.json`，取没撤回的 beta 版本里最高的那条，一个都没有就是 `null`；`release` 通道是 `null`；`plugins` 是 `{}`；`withdrawn.app` 来自 `withdrawn/<tag>` 附注 tag（原因是 tag 的说明，时间是打 tag 的时间）。`sequence` 是现存 `index-<n>` 里最大的 n 加 1。dry-run 时把这次构建的那一版当作已发布的一起算。
- [ ] `app-entry.json` 不合 schema、写的版本或 tag 跟 release 对不上、`withdrawn/` 指向的不是软件 release：都失败，不悄悄跳过。
- [ ] 签名用 `@openatelier/host-core/release-signing` 的 `signIndex`，私钥只从 `OA_INDEX_SIGNING_KEY` 来；签好后用 `readSignedIndex` 和 `signing.json` 里那一把公钥（0232：只有一把、没有备用）核一遍，核不过就失败。
- [ ] 发布：先删掉 `index-*` 草稿，再建草稿 `index-<sequence>`（正式、不是预发布），目标是 `beta` 当前的提交，传 `index.json`、`index.json.sig`，然后发布并显式设成 latest。正文写各通道的最新版本、下载链接和第一次安装怎么放行。
- [ ] 发完自检：请求 `releases/latest/download/index.json`、不跟跳转，跳到的 tag 必须是刚发的 `index-<sequence>`；再下载下来，字节必须跟刚签的一样。不对就失败，不清理旧清单。
- [ ] 清理：总清单 release 只留最近 10 条，多的先删 release 再删 tag。软件 release 不清。

文档：

- [ ] `docs/releasing.md` 加「发布流水线」一节：什么时候跑、四个 job、发布开关、门禁、失败了怎么重跑、首发流程。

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

### 新增依赖

- **`yaml`**（根 `devDependencies`，`^2.9.1`，锁文件里已有的那个版本）：单测按结构读 `publish-beta.yml`，钉住触发条件、权限、环境、并发组、机密挂在哪一步。不加的话只能把工作流写成 JSON 语法，人没法读。它没有安装脚本，不用放进 `allowBuilds`。
- **`@openatelier/protocol`**（根 `devDependencies` 的工作区链接，跟已有的 `@openatelier/host-core` 一样）：发布脚本用它的 schema 读写总清单和软件条目。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
