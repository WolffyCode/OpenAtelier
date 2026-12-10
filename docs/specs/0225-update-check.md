# 0225 软件更新：检查和下载

> **状态：** 进行中（共享接口和假 GitHub 已跟 0232 一批合进 alpha，`appUpdate` 话题已单独合进 alpha；检查和下载在 `feat/update-core` 上，送审中）
> **分支：** `feat/update-check`（共享接口，已合）、`feat/update-topic`（话题，已合）、`feat/update-core`（检查和下载）

## 背景

第一次 beta 发出去以后，装好的应用要自己发现新版本、下载、核对，等你点了再装。发布流水线（0184）往 GitHub 上发软件和一份签过名的总清单，安装和退回（0226）由 Mac 客户端的主进程做；这一份是中间那段：host 里的检查器拉总清单、核签名、下载、核软件包。三份同时做，所以总清单的格式、签名、给安装那一半的接口先单独提交，另外两份从那个提交拉分支。

## 用户场景

1. 用户开着 OpenAtelier Beta，过了 5 秒、之后每 4 小时查一次；有新版本时浮岛上出现提示（界面在 0227）。
2. 用户点「更新」：后台下载，断了下次接着下；下完核大小、sha256、包名、版本、签名和身份，核过了等你点「重启并安装」。
3. 有人拿旧的、或者被改过的清单骗软件：签名核不过、序号比见过的小，整份不用。
4. 已下好的那一版被撤回了、或者又出了更新的：下好的删掉，提示换成新的。

## 验收标准

共享接口（先单独提交）：

- [x] `@openatelier/protocol` 有总清单、软件条目（也是 `app-entry.json`）、`changes[]` 项、签名文件的 schema 和格式号；插件条目先不拆，`app.beta`、`app.release` 可以是 `null`。
- [x] `@openatelier/host-core/release-signing` 签总清单、核签名、从私钥推出公钥，发布流水线、生成钥匙的命令和 host 共用这一份。清单钥匙只有一把（0232），签名文件只有格式号和签名。核签名时签名文件格式不对、签名核不过、清单格式不认识、仓库不对，都整份不用，说出原因。
- [x] `@openatelier/protocol` 有换包结果（就是 `swap-result.json`）、装前再问一次的回答、「上一个版本」的 schema。
- [x] `@openatelier/host-core/app-update-install`（只用 node）给出：数据目录里软件更新的文件放哪（`appUpdatePaths`）、拼应用认的身份（`appRequirementOf`：包名 + 证书指纹，签名、打包检查、核新包都用它）、核软件包（`verifyAppPackage`，收完整版本号、自己换成三段，一定要给要满足的身份，措辞照 yyvpn；三段号的换算是 sdk 的 `coreVersionOf`，打包脚本也用它）、读签名里写的身份（`designatedRequirementOf`，打包检查用；打包脚本不再另写一份）、能不能就地换包（`installBlockOf`：临时位置、目录或包本身写不进、跨卷，给出是哪一种 `kind` 和给人看的 `message`）。
- [x] `host.sock` 多两条只给主进程的路由：装前再问一次（`POST /app-update/confirm-install`）、交上换包结果（`POST /app-update/install-result`）；`@openatelier/host/launcher` 导出 `confirmAppInstall`、`recordAppInstallResult`。正文不对回 400、检查器出错回 500、没有检查器回 404；页面连不上 `host.sock`。
- [x] testkit 的 `startFakeGitHubReleases(仓库)`：一份内存里的 release 模型（建、传附件、发布、设 latest、删 release 和 tag，列出时带目标提交和附件大小，规矩照 GitHub：草稿下不到、预发布当不了 latest、删 release 留 tag），加两个本机端口照 GitHub 的下载路径读它：`latest/download/` 302 到具体 tag 的绝对地址，`download/<tag>/` 再 302 到另一个源上地址不透明、带查询串的附件存储，附件支持 `Range`，能让下一次下载发一半就断。规矩照「不可改 release」：草稿不建 tag、发布后不能再传附件、发布过的 tag 名删了 release 或 tag 都不能再用（没发布过的草稿删了能再建）、删了 latest 回落到最近发布的正式 release。
- [x] Mac 客户端能读「上一个版本」的版本和画布格式号（`readPreviousRelease`）；应用包里页面、host 的位置只写在 `packaged-layout.ts` 一处。
- [x] `@openatelier/protocol` 的 `appUpdate` 话题单独提交（设计第 7.6 节），0227 的浮岛入口和应用菜单照它写，不等检查器做完：整份状态 `state`（阶段、正在用的版本、发现的版本和变更、下载进度、原因、一次性提示、上次检查时间、正在用的被撤回、上一个版本、上次换包结果）和六个方法（`check`、`download`、`cancelDownload`、`retry`、`skip`、`dismiss`）；主进程交给 host 的上下文 schema 也在这里。`appUpdate` 只有核心能提供。界面要靠的规则写在 schema 的注释里：`failed` 不带 `release` 是检查失败、带着是下载或核对失败可以重试；`problem` 不带「检查失败：」「更新失败：」前缀，由界面加；位置不对带 `blockedBy`（`translocated`、`notWritable`、`otherVolume`），界面按它给按钮；换包结果 `aborted`、`rolled-back` 一定有 `reason`。

检查和下载（照设计第 6、7 节；没打勾的还在做）：

- [x] `app.json` 格式 2 带上发版钥匙 `releaseKeys`（signing.json 的证书指纹和清单公钥）：打包时给了证书才从 signing.json 读、经构建写进去，签名也照这一份；ad-hoc 签的包和开发版是 `null`，不查更新。
- [x] 主进程只在打包版、`releaseKeys` 不为 `null` 时把更新上下文（清单公钥、证书指纹、去哪查、运行中的应用、「上一个版本」）和系统给那个地址的代理经启动器交给 host；两个变量每次都由启动器显式写，没给的清掉，不认从登录 shell 继承来的同名变量；没交就不查，状态里写原因。
- [x] 测试用的更新地址是主进程的测试开关（跟 0226 的放在一起，`apps/desktop/src/test-hooks.ts`），正式构建时整个裁掉；主进程把它写进上下文的 `baseUrl`，正式包永远是 `https://github.com`。host 不读任何测试变量；打包检查核正式包的 main.js 里没有、任何包的 host.js 里都没有这几个变量名。
- [x] 新包要满足的身份由上下文里的包名和证书指纹拼（`appRequirementOf`），不读运行中应用的签名；证书指纹不是 40 位十六进制、拼不出身份时整份上下文不认，不查也不装，原因写进状态。
- [x] 检查器：先认准 latest 那一份（只从第一跳的 `Location` 取 tag），核签名、序号（比见过的小、同号不同内容都不用）、仓库、各通道那一版的版本号（不是完整版本号、通道对不上都整份不用，`readSignedIndex` 里核，流水线也用这一份）；同通道比现在新、没撤回、没跳过、有本平台的包、系统版本够才提示；变更只列现在这版之后的。
- [x] 下载核对：下到 `.part`，大小和 sha256 不对删掉重下一次；解开后核包名、版本、签名和身份，不对就失败、写明原因，不放进待装。
- [x] 总清单里附件的文件名先按 schema 核（只许字母、数字和 `. _ + -`，不许带目录），才拼进下载路径；清单签过名也照核。
- [x] 撤回（0228 只做服务端，软件这头归这里）：撤回了的不再提示；已下好的那一版被撤回，删掉下好的、`notice` 写「已下好的 <版本> 被撤回了：<原因>」；正在用的那一版被撤回，状态带 `withdrawnCurrent: { reason }`，清单里不再撤回时跟着消失；已下好的出了更新的，删掉旧的、提示新的（`#recheckReady`）。
- [x] 检查器抛的错都在 `check()` 里接住：记日志；手动查的转成不带版本的「检查时出了错，稍后再试」，定时查的照旧，下一次照排；定时检查没人接，抛出去 host 就崩了。下载前的建目录、看剩余空间也在 `try` 里；磁盘写满说「磁盘空间不够」，解包那一步出错说「新版本没能放好」，不再都说「网络不通」。
- [x] 正在下载时不让跳过（回 CONFLICT，先取消）：下载还在写 `.part`、推进度，这时删下载、改状态会乱。
- [x] 下载器：已有的 `.part` 比清单写的大就从头下（不然永远 416）；写不进文件时连接也断掉；清单、签名这类小文件最多读 16 MiB；不跟着从 https 跳到 http。
- [x] 位置不对时状态带 `blockedBy`（是哪一种）；位置好了先回到「没事」再接着查，不留在「位置不对」。检查失败的 `problem` 不带「检查失败：」前缀，由界面加。
- [x] 换包结果：装上去起不来退回了的新版、手动回到上一个版本时换下来的那一版，都记成跳过，不再提示它（设计第 8.4、8.5 节）；中止的不记。
- [x] 下载断了：失败、带着那一版能重试，重试时带 `Range` 接着下，不从头来。
- [x] 下到一半取消：回到「有新版本」，已经收到的写完才关文件，再下带 `Range` 接着下；取消、断开时文件句柄都关掉（原来出错时不关，取消几次就漏几个）。
- [ ] 磁盘空间不够（可用空间不到下载大小的 3 倍就不下、写明原因）：要造一个快满的卷才测得到，测试里不挂盘，没测；逻辑在 `#downloadEntry` 开头的 `statfs`。
- [x] 装前再问一次（`confirmInstall`）经 `host.sock` 的端到端：能装回 `install`、装之前刚被撤回了回 `withdrawn` 带原因、出了更新的回 `newer`、清单拿不到或者是旧的回 `unreachable`。
- [x] 日志：检查器经 host 的日志器（`app-update` 那一路）记进 host 自己的日志。`~/Library/Logs/<应用名>/update.log` 只归主进程，0226 的装、退回和换包脚本写它，路径只在主进程算一处（0183 留下的建议由 0226 接了）。
- [x] 用现生成的测试证书正式签一个应用包、现生成的清单钥匙签总清单，经假 GitHub 在真 host 上走一遍「查到 → 下载 → 核过 → 待装」，放进 staging 的包认的就是「包名 + 那张证书」。
- [x] 整个应用用测试证书打一遍（`pnpm package:app --test --version 0.1.1-beta --p12 … --signing-config <测试用的 signing.json>`）：打包检查全过，签名里认的就是「包名 + 测试证书」，冒烟过，包里的 app.json 是格式 2、`releaseKeys` 跟测试用的 signing.json 一样；zip 209.6 MB。

## 设计

- **为什么先单独提交共享接口**：主人同意软件更新剩下的几份分三条线同时做（0225、0184、0226）。总清单格式、签名、给安装的接口三份都要用，先定下来、单独提交，另外两份从这个提交拉分支，免得各写一份。
- **签名为什么放 host-core 不放 protocol**：protocol 浏览器端也引，不能带 `node:crypto`。host 本来就要核签名，签和核放在一起归 host-core，开一个只用 node 的子路径，根目录的发布脚本也能引。
- **为什么 `confirmInstall`、`recordInstallResult` 走 `host.sock`**：窗口凭据页面也有，挂在协议的话题、方法上页面也调得到；设计要求这两个只给主进程调。`host.sock` 是数据目录里 0600 的 Unix 套接字，开沙箱的页面连不上，接回 host 时登记凭据走的也是它。
- **为什么「上一个版本」在 Mac 客户端读**：它的 `app.json` 格式归 `apps/web` 的 `desktop-bridge.ts`，host-core 引不了页面的包；主进程本来就读自己的 `app.json`。
- **新包要满足的身份为什么由 app.json 拼、不读运行中应用的签名**：读签名一旦失败（ad-hoc 签的、签名坏了），就会退化成「不核身份」，正好开在更新器最要紧的那道门上。证书指纹构建时就定了，跟清单公钥一起放在 `releaseKeys`；拼不出（不是 40 位十六进制）整份上下文不认，不查也不装。
- **为什么 `releaseKeys` 经打包脚本交给页面构建，不让构建自己读 signing.json**：签不签名、用哪份 signing.json（测试包用测试钥匙）是打包时才定的；构建只管把交来的写进去，开发版、ad-hoc 签的包就是 null。
- **为什么阶段里没有「安装中」**：装在主进程做，host 不知道；点了「重启并安装」到应用退出之间由页面自己显示。
- **下载出错时为什么先写完再关文件**：直接把两头的流拆掉会丢掉还没落盘的字节，续传就得从头来；不关又会漏句柄。所以停掉管道、把收到的写完、关好了才报错。
- **为什么装前再问一次（`confirmInstall`）不跟定时检查互斥**：装不装只看 `confirmInstall` 自己现拿的那份清单回的结论，跟定时检查同时跑也不会装错。两边都会照各自拿到的清单改状态，后改的那次说了算；最坏是状态晚一点对上，下一次检查就纠正了。主进程只在「已下好」、你点了「重启并安装」时才调；要是挡住它，正赶上定时检查就得等那一次查完，装的人反而多等。
- **日志归属**：检查器记进 host 自己的日志；`update.log` 只归主进程（0226 的装、退回、换包脚本写它），路径只在主进程算一处。
- 根 `package.json` 加了 `@openatelier/host-core` 工作区依赖（生成钥匙的命令用它推公钥，发布脚本也要用），`apps/host` 加了 `@openatelier/protocol` 和 `zod`，`apps/desktop` 加了 `@openatelier/host-core` 和 `@openatelier/protocol`。

## 验收记录

| 验收标准                     | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 总清单 schema、签名          | `packages/host-core/src/updates/release-signing.test.ts`：公钥是原始 32 字节、签名文件只有格式号和签名、签了核得过、签名文件格式不对、别的钥匙签的、清单被改过、格式不认识、仓库不对、签名核得过但某个通道的版本号没写通道或通道对不上                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 三段号只有一处               | `packages/sdk/src/version.test.ts`「三段号」两条；`scripts/release/package-app.ts` 改用 sdk 的 `coreVersionOf`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 核软件包、身份、能不能换包   | `packages/host-core/src/updates/app-update-install.test.ts`：拼身份、文件位置、previous 只认 `app-<版本>`、ad-hoc 签的假应用包名 / 版本 / 签名被改 / 身份不对各报各的原因、没签名读不出身份、临时位置、目录写不进（都带是哪一种）、能装（路径带中文和空格）                                                                                                                                                                                                                                                                                                                                                                                                        |
| host.sock 两条路由和启动器   | `apps/host/src/shell-socket.test.ts`「软件更新的两条路由」四条                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 假 GitHub                    | `packages/testkit/src/node/fake-github-releases.test.ts` 十条：两次跳转（绝对地址、换源、不透明）拿到附件、没有 latest / 草稿 / 没有的文件 404、Range 206 和 416、发一半就断、草稿不建 tag 且发布后不能再传附件、预发布和草稿当不了 latest 而新发布的正式版默认是、删 latest 回落、发布过的 tag 名删了 release 或 tag 都不能再用、没发布过的草稿删了能再建（没有 tag 可删）、列出时带目标提交和附件大小、能让下一次下载发一部分就停住；`publishWithAssets` 照流水线先建草稿、传齐再发布                                                                                                                                                                            |
| appUpdate 话题               | `packages/protocol/src/app-update.test.ts` 六条：方法和话题、阶段（没有「安装中」，多「不查」「位置不对」）、整份状态的必有和可选字段、位置不对带哪一种、换包结果中止和退回一定有原因、上下文的证书指纹；`packages/host-core/src/plugins/service-ownership.test.ts`：`appUpdate` 等核心服务出厂插件写了也提供不了                                                                                                                                                                                                                                                                                                                                                  |
| 读「上一个版本」             | `apps/desktop/src/previous-release.test.ts` 四条（含不止一个时当没有）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| app.json 带发版钥匙          | `apps/web/src/desktop-bridge.test.ts`：格式 2、`releaseKeys` 是 null 或两项都在、旧格式号和缺项都报出字段；`apps/web/build.test.ts`：打包给的 `OPENATELIER_RELEASE_KEYS` 写进 app.json，正式构建默认 null；测试钥匙整包打一遍（见上面验收标准）                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 主进程交上下文和代理         | `apps/desktop/src/app-update-context.test.ts`：钥匙和身份取自 app.json、带上「上一个版本」、没有发版钥匙不交；系统代理规则换成地址（PROXY、HTTPS、DIRECT、SOCKS、空）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| host 读上下文                | `apps/host/src/environment.test.ts`：上下文和代理照用、去哪查照上下文；环境里有测试地址变量 host 也不理；地址不是 http(s) 的、证书指纹缺了 / 空的 / 不是 40 位的上下文都不认，原因写明；不是 JSON、少字段不查。`scripts/release/package-checks.test.ts`：host.js 里有测试开关的变量名就不过                                                                                                                                                                                                                                                                                                                                                                        |
| 启动器显式写更新变量         | `apps/host/src/launcher.test.ts`「交给 host 的更新变量」三条：真起一个假 host 看它拿到的环境；主进程判直连时拿不到登录 shell 里的旧代理、给了代理就是这一个、没给更新时旧上下文和旧代理都不给（照旧的做法写，前一条和后一条会挂）                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 检查器（真 host、假 GitHub） | `apps/host/src/app-update.test.ts` 十条：位置不对带哪一种、好了接着查、检查失败不带前缀；有新版本带大小和变更；下到一半取消、断了、重试都带 Range 接着下，ad-hoc 签的包核身份不过、不放进待装；回到上一个版本时换下来的记跳过、上次结果 dismiss 后清掉；清单不是那把钥匙签的整份不用；撤回了的不再提示、正在用的被撤回带原因、出了更新的又提示、装旧的之前再问回 newer、跳过以后不再提示；装之前经 host.sock 再问回 install / withdrawn / unreachable；latest 退回到旧清单整份不用；签名核得过、版本号不对的清单整份不用且 host 不崩；状态文件写不进时手动查转成检查失败、host 不崩、好了照常查；正在下的时候跳过回 CONFLICT。运行中的应用放在带中文和空格的目录里 |
| 证书签的包走到待装           | `scripts/release/update-check-e2e.test.ts` 两条（要缓存里的 rcodesign，没有就整组跳过）：现生成测试证书正式签的包查到、下完、核过，放进 staging 的包认「包名 + 那张证书」；下好了被撤回删掉下好的、提示带原因                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 附件文件名                   | `packages/protocol/src/release-index.test.ts`：流水线的文件名照收，带目录、`..`、点开头、空格、反斜杠、空的都不收                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |     |
