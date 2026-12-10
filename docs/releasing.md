# 发版

本文讲 OpenAtelier 发版的版本号怎么来、Mac 版怎么打包、要用的钥匙有哪几把、怎么生成、放在哪，丢了会怎样。分支怎么流转见 [development.md 的分支和发布](development.md#分支和发布)。

## 版本号

软件的版本号不手写，从 Git 历史算出来（`scripts/release/versions.ts`），同一个提交在哪台机器上算都一样：

- **起点**是大版本标签 `major/app@<n>`，从 `n.0.0` 开始。还没打过时是 `0.0.0`。
- 之后 `alpha` 第一父链上每个**改到软件**的提交（平时就是一次合并）涨一次：标题类型是 `feat` 的涨第二位、第三位归零，其余涨第三位。分支上的中间提交不算。
- **什么算改到软件**：会进安装包的一切（`apps/`、`packages/`、`plugins/`、`vendor/`、`scripts/release/`、依赖和 TypeScript 配置），测试和文档不算；准确的规则是 `versions.ts` 里的 `APP_RELEASE_UNIT`。
- **这份规则一个大版本里不改。** 规则一改，老提交重算出来的号就变了，可能比已经发出去的还小。真要改，在改规则的那个合并提交上同时打新的 `major/app@<n+1>`（第一位进一，维护者决定），并更新 `versions.test.ts` 里钉住的那一份——不改那里测试就会红。
- **通道**：在 `beta` 分支上构建是 `<三段>-beta`，就是发布出去的版本号；本机、功能分支上构建是 `<三段>-alpha+<提交号前 8 位>`，不发布、不查更新。
- **`beta`、`release` 上按合进来的那个 `alpha` 提交算**（当前提交跟 `alpha` 最近的共同祖先，本地 `alpha` 和 `origin/alpha` 哪个新用哪个），不按它们自己的历史。所以要有 `alpha` 的历史：本机先 `git fetch`，CI 的 checkout 要 `fetch-depth: 0`；浅克隆、没有 `alpha` 的历史都直接报错。

第一次发布前，在要发的那个 `alpha` 提交上（不是 `beta` 上的合并提交）打起点标签，第一次 `beta` 就是 `0.0.0-beta`：

```sh
git tag major/app@0 <提交号>
git push origin major/app@0
```

页面构建时把这次的版本、通道、提交号和应用身份写进产物旁边的 `app.json`（格式在 `apps/web/src/desktop-bridge.ts`，怎么填在 `apps/web/src/boot/app-info.ts`），Mac 客户端从那里读，装好的应用不再调 git。应用身份按通道定：beta 叫「OpenAtelier Beta」、包名 `com.wolffycode.openatelier.beta`、数据放 `~/.openatelier-beta`；正式版叫「OpenAtelier」、`com.wolffycode.openatelier`、`~/.openatelier`；本机打的 alpha 包是「OpenAtelier Alpha」。**包名定了就永远不改**：系统靠「包名 + 签名证书」认同一个应用，改了等于换了一个应用。

## 打包

```sh
pnpm package:app
```

本机和发布流水线跑的是同一条命令（`scripts/release/package-app.ts`），依次做：

1. 构建页面，写出 `app.json`；
2. 把 host 和 Mac 客户端的主进程各打成 JS（`scripts/release/bundles.ts`）：装好的应用里没有仓库，出厂插件的清单和两半在这一步静态编进 host；
3. electron-builder 只出应用目录、不签名，用仓库里装好的 Electron；
4. 照锁文件单独装一棵内部引擎的 `node_modules` 放进应用包：引擎要从磁盘上找自己的文件、用同一个程序起自己的进程，不能编进 JS。用不到的两样不进安装包：Claude SDK 按平台自带的 claude 原生程序（三百多兆）在仓库根的 `pnpm-workspace.yaml` 里用 `ignoredOptionalDependencies` 从源头不装，开发版也没有——claude 从 PATH 找，以后模型提供方配置文件可以指定本地命令的路径；node-pty 里别的平台的预编译文件（它运行时只加载本平台那一份）在拷进应用包时按 `scripts/release/engine-modules.ts` 里声明的排除规则不拷；
5. 签名（见下）；
6. 打包检查：主进程里的测试开关正式包没有、测试包有（`apps/desktop/src/test-hooks.ts`，正式构建打主进程时整个换成空的）；`Info.plist` 的两个版本号是三段、包名对、每个 Helper.app 都写了 `CFBundleExecutable`；Electron 开关 `runAsNode` 开着（引擎靠它）、`cookieEncryption` 关着（开了会往钥匙串里写，每次更新都弹框）；codesign 严格校验过、签名里认的身份是「包名 + signing.json 里那张证书」；Claude SDK 自带的 claude 没装、node-pty 只有本平台的文件，引擎直接依赖的包、Claude SDK 的 JS 部分、node-pty 本平台的原生模块都在；
7. 用 `ditto` 打 zip，不带资源分叉和扩展属性，核一遍里面没有 `__MACOSX`；
8. 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），等 host 起好、插件都装上，再让它退出，确认这个包里起的进程（host、引擎）都停了；没过就删掉 zip；
9. 打印版本、zip 的大小和 sha256。

产物在 `dist/app/`。选项：

| 选项                                      | 做什么                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `--test`                                  | 测试包：`app.json` 里 `hasTestHooks` 是 true，认测试用的环境变量；主进程带着软件更新的测试开关 |
| `--version <完整版本号>`                  | 指定版本号（测试包用），通道和应用身份跟着它走                                                 |
| `--empty-shell`                           | 空壳版：一个插件都不编进去，只验「0 个插件也能起来」                                           |
| `--p12 <文件> --p12-password-file <文件>` | 用这张证书正式签名（只用于本机现生成的测试证书，配 `--signing-config`；正式的私钥只在 GitHub） |
| `--signing-config <文件>`                 | 应用认的证书指纹从这里读，默认 `scripts/release/signing.json`                                  |
| `--out <目录>`                            | 产物放哪，默认 `dist/app`                                                                      |
| `--skip-smoke`                            | 不跑冒烟                                                                                       |

**签名**：发布流水线从环境变量 `OA_MAC_SIGNING_P12`（p12 的 base64）和 `OA_MAC_SIGNING_P12_PASSWORD` 拿证书，本机用 `--p12` 和 `--p12-password-file`（两个一起给）；p12 只在签名那一刻写进权限 600 的临时文件，签完就删。都没给时，只有本机的 alpha 包 ad-hoc 签并警告：ad-hoc 的身份绑在这一版上，这个包更新不了、授权每次重来，只能自己试用；beta、release 的包没给证书直接失败。签名工具是 rcodesign（版本钉死），第一次用时下载到本机缓存、核过 sha256 才用；下载走 `curl`，要代理时设 `HTTPS_PROXY`。

**大小**：不去掉这两样时 zip 约 368 MB，去掉以后见 0224 的验收记录。

换包脚本 `apps/desktop/update/swap.sh` 放在应用包的 `Resources/update/` 下：装更新时主进程把它拷到包外独立拉起（需求 0226）。

## 装更新到一半断了

装更新时，换包脚本先把当前的包挪成「上一个版本」（`~/.openatelier-beta/app-updates/previous/app-<版本>`，目录名不带 `.app`），再把新包放进「应用程序」。两次挪包都是同一个卷里的改名，一瞬间做完；万一正好断在两步中间（关机、断电），「应用程序」里就没有 OpenAtelier Beta 了。这时：

1. 到 `~/.openatelier-beta/app-updates/previous/` 里，把 `app-<版本>` 改名成 `OpenAtelier Beta.app`，拖回「应用程序」；
2. 或者到 GitHub 的 release 页面重新下载一个版本装上。

新版换上以后、报告起好之前断掉的，下次打开的就是新版：起得来就照常用（主进程自己判「装上了」）；起不来没有人替它退回，也照上面的办法换回去。

## 钥匙

Mac 版不用苹果开发者证书，用我们自己的一张固定的自签名证书签名。系统靠「包名 + 签名证书」认出这是同一个应用：文件夹、完全磁盘访问这些授权，以及软件自己更新时核对新包，都靠它。发布用的总清单另用一把 Ed25519 私钥签名，软件只认它签的清单。

| 钥匙                | 用来                               | 放哪                                      |
| ------------------- | ---------------------------------- | ----------------------------------------- |
| 代码签名证书（p12） | 给每一版软件签名                   | **只在** GitHub 的 `publish` 环境的机密里 |
| 清单私钥（Ed25519） | 签发布用的总清单（以后也签插件包） | **只在** GitHub 的 `publish` 环境的机密里 |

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
