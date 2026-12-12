# 发版

本文讲 OpenAtelier 发版的版本号怎么来、Mac 版怎么打包、发布流水线怎么跑、有问题的版本怎么撤回、要用的钥匙有哪几把、怎么生成、放在哪，丢了会怎样。分支怎么流转见 [development.md 的分支和发布](development.md#分支和发布)。

## 版本号

软件的版本号不手写，从 Git 历史算出来（`scripts/release/versions.ts`），同一个提交在哪台机器上算都一样：

- **起点**是大版本标签 `major/app@<n>`，从 `n.0.0` 开始。还没打过时是 `0.0.0`。
- 之后 `alpha` 第一父链上每个**改到软件**的提交（平时就是一次合并）涨一次：标题类型是 `feat` 的涨第二位、第三位归零，其余涨第三位。分支上的中间提交不算。
- **什么算改到软件**：会进安装包的一切（`apps/`、`packages/`、`vendor/`、`scripts/release/`、依赖和 TypeScript 配置），测试和文档不算；准确的规则是 `versions.ts` 里的 `APP_RELEASE_UNIT`。`plugins/` 不算：插件各自发版（见下面的「插件的版本号」）。
- **这份规则一个大版本里不改。** 规则一改，老提交重算出来的号就变了，可能比已经发出去的还小。真要改，在改规则的那个合并提交上同时打新的 `major/app@<n+1>`（第一位进一，维护者决定），并更新 `versions.test.ts` 里钉住的那一份——不改那里测试就会红。
- **通道**：在 `beta` 分支上构建是 `<三段>-beta`，就是发布出去的版本号；本机、功能分支上构建是 `<三段>-alpha+<提交号前 8 位>`，不发布、不查更新。
- **`beta`、`release` 上按合进来的那个 `alpha` 提交算**（当前提交跟 `alpha` 最近的共同祖先，本地 `alpha` 和 `origin/alpha` 哪个新用哪个），不按它们自己的历史。所以要有 `alpha` 的历史：本机先 `git fetch`，CI 的 checkout 要 `fetch-depth: 0`；浅克隆、没有 `alpha` 的历史都直接报错。

第一次发布前，在要发的那个 `alpha` 提交上（不是 `beta` 上的合并提交）打起点标签，第一次 `beta` 就是 `0.0.0-beta`：

```sh
git tag major/app@0 <提交号>
git push origin major/app@0
```

### 插件的版本号

每个插件自己一个版本号，跟软件同一套算法（需求 0247），只是规则换成插件自己的（`scripts/plugins/plugin-units.ts`）：

- **起点**是 `major/<插件 id>@<n>`，比如 `major/openatelier.demo-card@0`。**没打起点标签的插件流水线不发**，打标签就是让它开始发版的开关。
- **什么算改到这个插件**：它目录里会进包的文件（`plugin.json`、`package.json`、`src/`、`i18n/`、`assets/`、`LICENSE`、`THIRD_PARTY_NOTICES.md`，不算测试、测试帮手和 `README.md`）；插件的打包脚本 `scripts/plugins/`；sdk 的源码 `packages/sdk/src/`（接口级别、记录登记用的都是构建时的 sdk，不算的话升接口级别时插件发不出去）；`pnpm-lock.yaml` 里这个插件的依赖变了（它在 `importers` 里那一段，或者从它的依赖走得到的包的解析）、或者构建工具 Vite 的解析变了。锁文件里别人的依赖变了不算。
- 版本号涨了不等于要发：流水线构建出来跟上一次发布的指纹比，一样（比如只改了注释）就「不用发」，这个号跳过。

页面构建时把这次的版本、通道、提交号和应用身份写进产物旁边的 `app.json`（格式在 `apps/web/src/desktop-bridge.ts`，怎么填在 `apps/web/src/boot/app-info.ts`），Mac 客户端从那里读，装好的应用不再调 git。应用身份按通道定：beta 叫「OpenAtelier Beta」、包名 `com.wolffycode.openatelier.beta`、数据放 `~/.openatelier-beta`；正式版叫「OpenAtelier」、`com.wolffycode.openatelier`、`~/.openatelier`；本机打的 alpha 包是「OpenAtelier Alpha」。**包名定了就永远不改**：系统靠「包名 + 签名证书」认同一个应用，改了等于换了一个应用。正式签名的包，`app.json` 里还有 `releaseKeys`（`signing.json` 的证书指纹和清单公钥）：软件自己更新时只认这把公钥签的总清单、只装「包名 + 这张证书」签的新包；ad-hoc 签的 alpha 包和开发版这一项是 `null`，不查更新。

## 打包

```sh
pnpm package:app --without-seeds
```

本机和发布流水线跑的是同一条命令（`scripts/release/package-app.ts`）。安装包带不带插件包（需求 0268）没有默认，二选一：`--seeds <目录>`（发布流水线 `seeds` 作业交来的种子目录）或 `--without-seeds`（空壳版：本机打的、测试包）；都没给就报错，免得正式包漏带也照样打出来。ad-hoc 签的包没有清单公钥，只能 `--without-seeds`。依次做：

1. 构建页面，写出 `app.json`（给了证书就把 `signing.json` 的公开部分一起写进去）；带种子时核种子清单是这一版的、签名文件在、每个包的字节数和 sha256 跟清单一样，只把清单、签名和列的包拷进 `Contents/Resources/app/plugins/`（只拷字节，不跑插件代码）；
2. 把 host 和 Mac 客户端的主进程各打成 JS（`scripts/release/bundles.ts`）：装好的应用里没有仓库，插件不编进 host，都从插件仓装（需求 0242）；
3. electron-builder 只出应用目录、不签名，用仓库里装好的 Electron；
4. 签名（见下）；
5. 打包检查：主进程里的测试开关正式包没有、测试包有（`apps/desktop/src/test-hooks.ts`，正式构建打主进程时整个换成空的）；`Info.plist` 的两个版本号是三段、包名对、每个 Helper.app 都写了 `CFBundleExecutable`、`CFBundleIconFile` 指到的 `.icns` 在包里而且是这个通道的那份（见下面的软件图标）；Electron 开关 `runAsNode` 开着（Mac 客户端靠它用同一个程序起 host）、`cookieEncryption` 关着（开了会往钥匙串里写，每次更新都弹框）；codesign 严格校验过、签名里认的身份是「包名 + signing.json 里那张证书」；带种子的用 `app.json` 的清单公钥照 host 的核法读得出种子清单、列的包都在，`--without-seeds` 打的没有 `plugins/`；
6. 用 `ditto` 打 zip，不带资源分叉和扩展属性，核一遍里面没有 `__MACOSX`；
7. 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），等 host 起好、插件都装上，再让它退出，确认这个包里起的进程都停了；没过就删掉 zip；
8. 打印版本、zip 的大小和 sha256。

产物在 `dist/app/`。选项：

| 选项                                      | 做什么                                                                                                                                                                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--test`                                  | 测试包：`app.json` 里 `hasTestHooks` 是 true，认测试用的环境变量；主进程带着软件更新的测试开关                                                                                                                                                |
| `--version <完整版本号>`                  | 指定版本号（测试包用），通道和应用身份跟着它走                                                                                                                                                                                                |
| `--p12 <文件> --p12-password-file <文件>` | 用这张证书正式签名（只用于本机现生成的测试证书，配 `--signing-config`；正式的私钥只在 GitHub）                                                                                                                                                |
| `--signing-config <文件>`                 | 证书指纹和清单公钥从这里读（给了证书才读），签名照它、写进 `app.json`，默认 `scripts/release/signing.json`                                                                                                                                    |
| `--out <目录>`                            | 产物放哪，默认 `dist/app`                                                                                                                                                                                                                     |
| `--skip-smoke`                            | 不跑冒烟                                                                                                                                                                                                                                      |
| `--result <文件>`                         | 打完把版本、通道、提交号、最低系统版本、两边的插件接口级别（`pluginApi` 对客户端内核、`hostPluginApi` 对主机内核）、数据格式号和 zip（路径、文件名、大小、sha256）写成一行 JSON，发布流水线读它（格式在 `scripts/release/package-result.ts`） |

**签名**：发布流水线从环境变量 `OA_MAC_SIGNING_P12`（p12 的 base64）和 `OA_MAC_SIGNING_P12_PASSWORD` 拿证书，本机用 `--p12` 和 `--p12-password-file`（两个一起给）；p12 只在签名那一刻写进权限 600 的临时文件，签完就删。都没给时，只有本机的 alpha 包 ad-hoc 签并警告：ad-hoc 的身份绑在这一版上，这个包更新不了、授权每次重来，只能自己试用；beta、release 的包没给证书直接失败。签名工具是 rcodesign（版本钉死），第一次用时下载到本机缓存、核过 sha256 才用；下载走 `curl`，要代理时设 `HTTPS_PROXY`。

**大小**：不去掉这两样时 zip 约 368 MB，去掉以后见 0224 的验收记录。

换包脚本 `apps/desktop/update/swap.sh` 放在应用包的 `Resources/update/` 下：装更新时主进程把它拷到包外独立拉起（需求 0226）。

**软件图标**（需求 0234）在 `apps/desktop/icons/` 下，每个通道一个目录，目录名就是通道名（`apps/web/src/desktop-bridge.ts` 的 `RELEASE_IDENTITIES` 的键），没打包的开发版是 `dev`；布局写在 `apps/desktop/src/app-icons.ts`。正式版不带色带，beta、alpha、开发版在底部各有一条橙、紫、绿的色带，几个通道同时装着时分得出来。

| 文件                  | 是什么                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `icon.svg`            | 大图母版，128 点起用；带色带的通道在色带上写着通道名                                        |
| `icon-small.svg`      | 16、32 点的简化版（去掉点阵和星芒、卡片加大，色带只留颜色），带投影和玻璃边，画 64 像素那张 |
| `icon-small-flat.svg` | 同一个简化版不带投影和玻璃边、只描一圈淡边，画 16、32 像素那几张                            |
| `icon.icns`           | 发布通道的成品，打包时按这次的通道交给 electron-builder                                     |
| `icon.png`            | 只有 `dev` 有：1024 的成品，开发版启动时设成程序坞图标                                      |

浏览器页面的网站图标 `apps/web/public/favicon.png` 是正式版简化版的 32 像素图。改了母版以后在 macOS 上跑 `pnpm release:app-icons`（`scripts/release/render-app-icons.ts`）重新生成全部成品，跟母版一起提交：它用无头 Chromium 按每个尺寸原像素、透明底画 SVG，再用系统的 `iconutil` 打 `.icns`。打包只用提交了的成品，不现生成：色带上的通道名用的是系统字体，换一台机器画出来会有细微差别，以提交的成品为准。

## 发布流水线

只发 `beta`。把 `alpha` 合进 `beta` 并推送，GitHub 上的工作流 `.github/workflows/publish-beta.yml` 就会跑；也能在 Actions 页面手动跑（`workflow_dispatch`），可以勾 `dry-run`。一次只跑一次：连着推两次，后一次排队等前一次跑完（并发组 `publish-beta`）。七个 job，软件、插件两条线，最后汇到 index：

| job             | 在哪跑                       | 权限                                                           | 做什么                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ---------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| plan            | ubuntu                       | 只读                                                           | `pnpm release:plan`：核 `beta` 上只有从 `alpha` 合进来的东西；软件算版本号和变更记录、过版本门禁，定「发布」还是「没改」；每个打过起点标签的插件算版本号、过同一个版本门禁，定「构建」还是「没改」；看线上的总清单是不是最新的。不跑插件代码                                                                                                                                          |
| build           | macOS arm64                  | 只读，`publish` 环境                                           | 要发软件、`seeds` 成了才跑：`pnpm package:app --seeds` 打正式包，带 `seeds` 定好、签好的插件包（只拷字节、核 sha256），在拿签名证书的那一步里                                                                                                                                                                                                                                         |
| publish         | ubuntu                       | 能写，不拿机密                                                 | `pnpm release:publish-app`：删掉上次留下的同名草稿，生成 `app-entry.json`，建草稿预发布 `app-v<版本>`、传 zip 和 `app-entry.json`、再发布                                                                                                                                                                                                                                             |
| build-plugin    | ubuntu，每个要构建的插件一个 | 只读，不进环境、没有机密                                       | `pnpm release:build-plugin` 在没有网络的容器里打包（跑插件代码）、跟上一次发布的指纹比；一样就报「不用发」，不一样出没签名的包；容器外先核输出目录（只有结果和这一个包，都是普通文件）再上传                                                                                                                                                                                          |
| sign-plugin     | ubuntu，每个要构建的插件一个 | 只读，`publish` 环境                                           | 只下自己那个插件的构建产物；`pnpm release:check-plugin-build` 只读字节核它就是 plan 让发的那个包（id、版本、指纹、构建提交），再 `pnpm sign:plugin` 签它                                                                                                                                                                                                                              |
| seeds           | ubuntu                       | 只读，`publish` 环境                                           | 要发软件时跑（需求 0268）：`pnpm release:seeds` 按 plan 的 `seeds`（带 `uiRole` 的系统插件）定安装包带哪一版——这次签了的用这次的，没构建或「不用发」的取总清单里没撤回、接口兼容的最新版，不兼容就失败——写成 `seeds.json`，用清单私钥签；只有种子插件这次要构建却没有签名产物时失败，别的插件签名挂了不挡软件                                                                         |
| publish-plugins | ubuntu                       | 能写，不拿机密                                                 | `pnpm release:publish-plugins`：每个签好的包用软件认的公钥再核一遍（确实签了名），都过了才逐个建预发布 `plugin-<id>-v<版本>`、传包和产物清单 `<id>-<版本>.plugin.json`、再发布                                                                                                                                                                                                        |
| index           | ubuntu                       | 能写，`publish` 环境，并发组 `openatelier-index`（跟撤回共用） | 软件要发、线上的总清单不是最新的、这次发了插件、或者 dry-run 有插件要发才跑。`pnpm release:build-index` 从全部已发布的 release 和撤回记号重算总清单（软件条目和插件条目，见下面「总清单里的插件条目」） → `pnpm release:sign-index` 签名 → `pnpm release:publish-index` 发成 latest 的 `index-<n>`、自检 latest 跳到它、总清单只留最近 10 条、每个插件的 release 只留版本最高的 10 条 |

**插件代码只在 build-plugin 的容器里跑**（需求 0247）：打包要构建、在子进程里跑插件的登记，插件代码（含打进包的第三方依赖）起的孙进程能活过这一步；GitHub 的 runner 上它还有免密 sudo，能找到这次运行的令牌，删掉重传本次运行的任何产物（别的插件的包、plan.json）。所以：

- 一个插件一个构建 job，没有任何机密；打包那一步关进 `docker run --rm --network none` 的容器：没网、看不到 runner 的进程和令牌，仓库只读，只有输出目录能写，跑完容器连同孙进程一起没了。镜像按 digest 钉住（`publish-beta.yml` 里 build-plugin 的 `PLUGIN_BUILD_IMAGE`，Node 跟 `.node-version` 一致、带 git）。换 Node 版本时一起换这个镜像。
- 别的 job 装依赖都带 `--ignore-scripts`（工作区里的插件包也是插件的代码；插件的 `package.json` 本来就不许有 `scripts`，打包检查拦），根上要的 `build:vendor` 单列一步。
- plan 不跑插件代码（它的结论是后面所有 job 的依据）；`plan.json` 和软件的打包结果经产物传，用它们的 job 先按 job 输出带来的 sha256 核过（job 输出只有写它的 job 改得了；打包结果里写着 zip 的 sha256，zip 跟着核）。
- 签名 job 只读包的字节，核过（id、版本、按清单现算的指纹、构建提交）才签；发布前再用公钥核一遍，要确实签了名。

**总清单里的插件条目**（需求 0249，`scripts/release/plugin-entries.ts`）：每次重算时，每个插件取已发布、没撤回、版本最高的那一版 beta，从它的产物清单附件生成条目，不下整包；包的大小和 sha256 取 GitHub 列 release 时给的附件 `digest`（上传时由 GitHub 算，开了「不可改 release」以后锁死）。`minApp` 是没撤回的 beta 软件版本里两边接口级别都够的最早一版：插件要 `page` 的看软件条目的 `pluginApi`，要 `host` 的看 `hostPluginApi`，0249 以前发的软件版本没有 `hostPluginApi`，装不了要 `host` 的插件。`requires.plugins` 从同一次算出的条目推。**坏一条只丢这一条**：那一版读不出（没有 digest、产物清单坏了）、算不出 `minApp`、硬依赖这次没人提供的插件，这次不进总清单、日志里写原因，整份照样发，软件发版不因插件卡住。

**发布开关**：仓库变量 `OA_PUBLISH_ENABLED` 不是 `true`，或者手动跑时勾了 `dry-run`，就只构建、签名、冒烟、生成并签好总清单，不建、不改、不删任何 release；签好的总清单留在这次运行的产物 `index` 里，可以下下来看。

**版本门禁**（跟已发布的软件 release 比，撤回过的也算已发布）：

- 没发过，或者比已发布的最高版本大：发。
- 跟已发布的某一版一样，而且那一版的提交是这次合进来的 `alpha` 提交的祖先、附件齐全：软件没改（比如只改了文档）。线上的总清单不是最新的就只补总清单，是最新的就到此为止。
- 比已发布的小、一样但提交接不上、一样但附件不齐：失败，不覆盖已经发出去的包。
- `beta` 上有直接提交的改动、或者合并时夹带了改动：失败。`beta` 只从 `alpha` 合，有问题从 `alpha` 拉 `fix/` 分支修。

**失败了怎么办**：在 Actions 页面对这次运行点「Re-run all jobs」，从 plan 重新算起。软件已经发出去、总清单没发的，plan 会认出来，只补总清单；publish 留下的草稿，重跑时先删掉再发。总清单每次都从已发布的 release 整份重算，并发组顶掉、重跑都不会丢东西。

- **插件挂了不挡软件**：插件的构建、签名、发布哪一步失败，index 照样跑（只要软件那边没失败），软件的总清单照常发。修好插件以后「Re-run all jobs」，plan 会判插件「构建」。
- **publish-plugins 发到一半断了**：也点「Re-run all jobs」。已经发出去的插件 plan 判「没改」，留下的草稿重发时先删。
- **别用「Re-run failed jobs」**：它跳过 plan，只重跑挂了的那个 job。比如 publish 在最后一步网络出错、GitHub 其实已经发布了，单独重跑 publish 会报「已经发布过」，index 就永远跑不到；重跑全部时 plan 会判「只补总清单」。
- 重跑一次手动触发的运行，沿用当时选的 `dry-run`。
- **别手动删最新的那份总清单**：开了「不可改 release」以后，删掉的 release 的 tag 名再也不能用，而下一份总清单的序号是按现存的 `index-<n>` 算的，会撞上那个名字。流水线自己清理时只删最旧的，最新的一直在。

**机密**：`OA_MAC_SIGNING_P12`、`OA_MAC_SIGNING_P12_PASSWORD` 只挂在 build 的「打包并签名」那一步，`OA_INDEX_SIGNING_KEY` 只挂在 sign-plugin 的「签插件包」和 index 的「签总清单」那两步（两步都一开头读出私钥、就从环境变量里删掉），都放在 `publish` 环境里，环境只许 `beta` 用。能往 `beta` 推、能改工作流的人就能拿走它们，所以 `beta` 要设分支保护：只有维护者能推、禁止强推和删除。

### 第一次推 beta

这些是在 GitHub 上的对外操作，由维护者自己做：

1. 建 `publish` 环境，部署分支只许 `beta`；生成钥匙（见下面的「生成（一次）」），`signing.json` 已经提交进 `alpha`。
2. 设仓库变量 `OA_PUBLISH_ENABLED=false`；设 `beta` 的分支保护；打开「不可改 release」（Settings › Releases）。
3. 在要发的那个 `alpha` 提交上打起点标签 `major/app@0` 并推送（见上面的「版本号」）。
4. 把 `alpha` 合进 `beta` 并推送：开关关着，只跑一遍不发布的。看四个 job 都过了，下载产物 `index` 看一眼总清单。再设 `OA_REHEARSE_INDEX_FAILURE=true` 手动跑一次 dry-run，看 index 在发布总清单之前失败，然后改回 `false`。
5. 把 `OA_PUBLISH_ENABLED` 改成 `true`，在 `beta` 上手动跑一次：真发布 `0.0.0-beta`，仓库首页的「Latest」就是这份总清单。
6. 在自己的 Mac 上装 `0.0.0-beta`（照总清单 release 正文里的「第一次安装」）。
7. 发下一版（`0.0.1-beta`）时演练「发到一半失败再重跑」：先设 `OA_REHEARSE_INDEX_FAILURE=true`，软件发出去以后 index 会在发布总清单之前失败；改回 `false`，对这次运行点「Re-run all jobs」，plan 应当判「只补总清单」，最后 latest 指向新的总清单。装着的 `0.0.0-beta` 应当能自己更新到 `0.0.1-beta`。
8. 再演练一次「publish 留下草稿」：在 publish 传 zip 的时候取消这次运行（或者先在 release 页面手动建一份同名的草稿 `app-v<版本>`），然后「Re-run all jobs」，确认开了「不可改 release」以后草稿照样能删、能重发。

#### 演练清单

首发和演练时照这一份逐项勾（这些在本机的测试里验不到）。

dry-run 能验的：

- [ ] macos-15 的新机器上第一次下载 Electron；rcodesign 下载、核 sha256；用真证书签正式包。
- [ ] `signing.json` 里的公钥跟 `OA_INDEX_SIGNING_KEY` 配得上：签总清单那一步签完自己核得过。
- [ ] CI 检出后 HEAD 是 `beta`、有 `origin/alpha`、找得到 `major/app@0`；plan 用只读令牌能列 release、下附件。
- [ ] upload-artifact 和 download-artifact 两个版本配合得上；产物 `app` 里 `result.json` 和 zip 在同一层。
- [ ] dry-run 时 index 会下 `app-result`、带上 `--pending-result`；有插件要发时下 `signed-plugin-*`、带上 `--pending-plugins`；产物 `index` 里总清单的内容对（软件条目有 `hostPluginApi`，待发布的插件有条目）。
- [ ] dry-run 时插件的签名 job 全挂：index 下 `signed-plugin-*` 匹配到 0 个也不失败，重算日志里写「待发布的插件核不过……这次都不算」和缺的是哪个，软件条目照常。
- [ ] 从 `beta` 以外的分支手动触发，会被 plan 和 `publish` 环境的分支限制挡住。
- [ ] build-plugin：ubuntu runner 上 `docker pull` 钉住 digest 的镜像拉得下来；容器里以 runner 的用户跑，git 不报 dubious ownership，算出来的版本号跟 plan 的一样；容器里连不上网；输出目录里只有结果和包。
- [ ] 不跑安装脚本、单跑 `build:vendor` 以后，plan、sign-plugin、publish、publish-plugins、index 的脚本都跑得起来。

只有真发布才能验的：

- [ ] GitHub 列 release 时插件包附件带 `digest`（`sha256:…`），跟包现算的一样；重算的总清单里插件条目的 sha256 就是它。
- [ ] 开了「不可改 release」以后，草稿照样能删、能重发（上面第 8 步）。
- [ ] `--latest=true` 以后，仓库首页的「Latest」就是 `index-<n>`；发完自检在 30 秒（10 次 × 3 秒）里对得上。
- [ ] 「总清单故意失败 → 重跑只补总清单」：「Re-run all jobs」和「Re-run failed jobs」各试一次，两种都应当补上（总清单从已发布的 release 整份重算，软件 release 这时已经发出去了）。「Re-run failed jobs」补不上的只有 publish 在 GitHub 已经发布以后才报错那一种（见「失败了怎么办」），这种不用专门演练。
- [ ] 连着推两次 `beta`：第二次排队等第一次跑完，plan 判「软件没改」或「什么都不做」。
- [ ] 总清单超过 10 份以后的清理：多出来的 release 和 tag 都删掉了。

## 装更新到一半断了

装更新时，换包脚本先把当前的包挪成「上一个版本」（`~/.openatelier-beta/app-updates/previous/app-<版本>`，目录名不带 `.app`），再把新包放进「应用程序」。两次挪包都是同一个卷里的改名，一瞬间做完；万一正好断在两步中间（关机、断电），「应用程序」里就没有 OpenAtelier Beta 了。这时：

1. 到 `~/.openatelier-beta/app-updates/previous/` 里，把 `app-<版本>` 改名成 `OpenAtelier Beta.app`，拖回「应用程序」；
2. 或者到 GitHub 的 release 页面重新下载一个版本装上。

新版换上以后、报告起好之前断掉的，下次打开的就是新版：起得来就照常用（主进程自己判「装上了」）；起不来没有人替它退回，也照上面的办法换回去。

## 撤回

发出去的 beta 有问题时撤下来。开了「不可改 release」以后发出去的 release 改不了附件，也不删（删了版本号就作废），所以撤回不动 release 本身：在 GitHub 上打一个附注 tag `withdrawn/<tag>`（说明就是原因），标题前加「（已撤回）」，再重算总清单。工作流是 `.github/workflows/withdraw.yml`，只在 `beta` 上、发布开关开着时跑：

```sh
gh workflow run withdraw.yml --ref beta --repo WolffyCode/OpenAtelier \
  -f tag=app-v0.3.1-beta -f reason="启动时会把画布清空"
```

- 三步：打记号（不进并发组，`pnpm release:withdraw`）→ 重算总清单（跟发布流水线共用并发组 `openatelier-index`，同一段脚本）→ 补触发一次发布，保证 `beta` 最新的提交已经发出去。
- 重算以后：总清单里 beta 回到上一个没撤回的版本，`withdrawn.app` 里有这一版、原因和时间；beta 的版本全被撤回时 `app.beta` 是 `null`。
- 插件也一样撤（需求 0247）：`tag` 填 `plugin-<id>-v<版本>`；重算以后 `withdrawn.plugins.<id>` 里有这一版、原因和时间。插件的 release 只留 10 条，删掉的旧 release 的撤回记号照样留着、照样写进总清单；这种版本做撤回的撤回时只删记号（没有标题可改了）。
- 软件那头：还没装的不再被推荐；已经下好、还没装的，下次检查或者点「重启并安装」时删掉下载，提示「已下好的 0.3.1-beta 被撤回了：<原因>」；已经装上的，浮岛提示「这个版本已撤回：<原因>」，带「回到上一个版本」，不自动退。
- 撤软件的一版之前先核（需求 0268）：撤回以后，每个系统插件还有没有接口级别够它用、没撤回的软件版本（带页面一侧的掉出去新装的机器拿不到这块界面；只有后台的不在安装包里，用户机器上会被移除）；没有就拒绝撤回，写清哪几个会掉出总清单。先发一版够新的软件再撤。
- 原因写一句话（一行），会显示给装着这一版的人。同一版已经用别的原因撤回过，会失败，不覆盖；要改原因，先撤回的撤回再撤一次。
- 中途失败了，或者重算那一步显示 cancelled（被并发组顶掉了），在 Actions 页面对这次运行点「Re-run failed jobs」：只重跑失败的那一步和它后面的。跟发布流水线不一样，这里别用「Re-run all jobs」：撤回的撤回在第一步已经删了记号、改了标题，从头重跑会报「没有撤回过」，后面的重算就跑不到。第一步自己失败了，重跑它也行：撤回时记号已经打上、原因一样就不再重打，只补标题；撤回的撤回时记号已经删了，只去掉标题前缀。
- 三步都只在 `beta` 上跑，后两步还核发布开关：关掉开关以后再对它们点重跑，不会把总清单发出去。

**撤回的撤回**（撤错了）：

```sh
gh workflow run withdraw.yml --ref beta --repo WolffyCode/OpenAtelier \
  -f tag=app-v0.3.1-beta -f undo=true
```

删掉 `withdrawn/<tag>`、标题去掉「（已撤回）」，照样重算总清单、补一次发布。`withdrawn/…` 是普通的 git tag，不受「不可改 release」管，删得掉。

#### 撤回演练清单

首发以后演练撤回时照这一份逐项勾（这些在本机的测试里验不到，0228 审核员列的）：

- [ ] 用工作流自带的令牌依次调 `POST git/tags`、`POST git/refs`，在开了「不可改 release」的仓库里建 `withdrawn/app-v…` 不被拦（仓库要是设了 tag 规则集也要看）；打 tag 的时间（到秒）被接受。
- [ ] 对已发布、不可改的预发布用 `gh release edit --title` 改得了标题，附件不动。
- [ ] 用 `DELETE git/refs/tags/withdrawn/…` 删掉记号以后，用同一个名字再撤回一次，建得成。
- [ ] 下一个 job 检出时带得下这个 tag，重算读得出原因和时间（经 API 建的 tag，说明末尾没有换行，读出来也对）。
- [ ] 补发能用工作流自带的令牌触发 `publish-beta`，plan 判「什么都不做」或「只补总清单」以后结束。
- [ ] 从 `beta` 以外的分支手动触发：三个 job 都不跑；`publish` 环境的分支限制也挡得住重算。
- [ ] 撤回的运行跟发布的运行撞在并发组 `openatelier-index` 里时，顶掉和排队的实际表现；被顶掉的点「Re-run failed jobs」补得上。
- [ ] 「Re-run failed jobs」对被并发组顶掉、状态是 cancelled 的 job 也会重跑。
- [ ] 发布流水线 index 的组名：真发布时进 `openatelier-index`，dry-run 时进 `openatelier-index-dry-run-<run_id>`。
- [ ] 软件那头（0225 的检查器、0227 的浮岛）：装着被撤版本的人看到「这个版本已撤回：<原因>」，带「回到上一个版本」；已经下好的那一版被删掉，提示被撤回了。

## 钥匙

Mac 版不用苹果开发者证书，用我们自己的一张固定的自签名证书签名。系统靠「包名 + 签名证书」认出这是同一个应用：文件夹、完全磁盘访问这些授权，以及软件自己更新时核对新包，都靠它。发布用的总清单另用一把 Ed25519 私钥签名，软件只认它签的清单。

| 钥匙                | 用来                     | 放哪                                      |
| ------------------- | ------------------------ | ----------------------------------------- |
| 代码签名证书（p12） | 给每一版软件签名         | **只在** GitHub 的 `publish` 环境的机密里 |
| 清单私钥（Ed25519） | 签发布用的总清单和插件包 | **只在** GitHub 的 `publish` 环境的机密里 |

- 各只有一把，**不做备份、没有备用**（维护者定，需求 0232）。本机不留私钥，生成时私钥只在内存里，直接写进 GitHub。
- 公开的部分（证书的 SHA-1 指纹、清单公钥）放在仓库的 `scripts/release/signing.json`，签名脚本和软件都从这里读。**私钥一个字都不进任何仓库**；提交前的密钥扫描会查。
- 钥匙不导进任何钥匙串、不加系统信任：签名工具 `rcodesign` 直接读 p12。

## 生成（一次）

先在仓库的 Settings › Environments 里建好 `publish` 环境：New environment，名字填 `publish`；在 Deployment branches and tags 里选 Selected branches and tags，只加 `beta`。然后在自己的 Mac 上、仓库里跑一条命令（`gh` 要先登录，终端连 GitHub 要代理的先设 `HTTPS_PROXY`）：

```sh
pnpm release:create-keys
```

- 生成一张自签名代码签名证书（RSA 3072，20 年，只能签代码）和一把 Ed25519，私钥只在内存里，经管道交给 `gh secret set` 写进 `publish` 环境的三个机密：`OA_MAC_SIGNING_P12`（p12 的 base64）、`OA_MAC_SIGNING_P12_PASSWORD`（随机口令）、`OA_INDEX_SIGNING_KEY`（Ed25519 私钥）。本机不留。
- 三个都写进去以后，把公开的部分写成 `scripts/release/signing.json` 并打印出来。照常提交、合进 `alpha`。
- 已经有 `signing.json`，或者 `publish` 环境里已经有这三个机密中的任何一个，就拒绝：重新生成等于换了一个应用（见下一节），不能顺手覆盖。只看本机的 `signing.json` 不够，在还没有它的检出里（提交还没合进 `alpha`、更早拉出的 worktree、另一台电脑还没 `pull`）再跑一次，就会悄悄覆盖正在用的钥匙，所以生成前先用 `gh secret list` 查 GitHub 上有没有。
- 中途出错（比如 `gh` 没登录、写到第二个断了）时 `signing.json` 不会写。已经写进去的机密，下次跑时会被拒绝，报错里给出删掉它们的 `gh secret delete …` 命令；照着删掉再跑一遍，整套重新生成。
- 写完可以用 `gh secret list --env publish --repo WolffyCode/OpenAtelier` 看三个名字都在。

## 丢了或泄露了

没有备份、没有备用，所以钥匙出事就只能整套重新生成：先删掉 GitHub 上的三个机密和仓库里的 `scripts/release/signing.json`，再照上一节跑一遍，提交、合进 `alpha`、带到 `beta` 发一版。删机密的命令：

```sh
gh secret delete OA_MAC_SIGNING_P12 --env publish --repo WolffyCode/OpenAtelier
gh secret delete OA_MAC_SIGNING_P12_PASSWORD --env publish --repo WolffyCode/OpenAtelier
gh secret delete OA_INDEX_SIGNING_KEY --env publish --repo WolffyCode/OpenAtelier
```

代价：新的一版换了签名身份和清单钥匙，**已装的软件认不出它**，自己更新不了；所有人都要去 GitHub 的 release 页面手动下载重装，文件夹、完全磁盘访问这些授权全部重给。那一版的更新说明里写清楚。

- 证书泄露了：别人能签出被系统认作同一个应用的包，手动发给人装就会继承授权；自动更新只从这个仓库的 release 下载、还要核总清单的签名，单有证书进不来，两把都泄露才进得来。不管哪一把出事，都照上面整套换掉。
- GitHub 上的机密不会自己丢；会丢的是仓库或 `publish` 环境被删。删之前想清楚。
