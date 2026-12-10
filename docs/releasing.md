# 发版

本文讲 OpenAtelier 发版的版本号怎么来、Mac 版怎么打包、要用的钥匙有哪几把、怎么生成、放在哪、怎么备份和演练、出了事怎么换。分支怎么流转见 [development.md 的分支和发布](development.md#分支和发布)。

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
6. 打包检查：`Info.plist` 的两个版本号是三段、包名对、每个 Helper.app 都写了 `CFBundleExecutable`；Electron 开关 `runAsNode` 开着（引擎靠它）、`cookieEncryption` 关着（开了会往钥匙串里写，每次更新都弹框）；codesign 严格校验过、签名里认的身份是「包名 + 现用或备用证书」；Claude SDK 自带的 claude 没装、node-pty 只有本平台的文件，引擎直接依赖的包、Claude SDK 的 JS 部分、node-pty 本平台的原生模块都在；
7. 用 `ditto` 打 zip，不带资源分叉和扩展属性，核一遍里面没有 `__MACOSX`；
8. 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），等 host 起好、插件都装上，再让它退出，确认这个包里起的进程（host、引擎）都停了；没过就删掉 zip；
9. 打印版本、zip 的大小和 sha256。

产物在 `dist/app/`。选项：

| 选项                                      | 做什么                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| `--test`                                  | 测试包：`app.json` 里 `hasTestHooks` 是 true，认测试用的环境变量               |
| `--version <完整版本号>`                  | 指定版本号（测试包用），通道和应用身份跟着它走                                 |
| `--empty-shell`                           | 空壳版：一个插件都不编进去，只验「0 个插件也能起来」                           |
| `--p12 <文件> --p12-password-file <文件>` | 用这张证书正式签名（本机从加密映像里拿：`certificates/current/` 下的两个文件） |
| `--signing-config <文件>`                 | 应用认的证书指纹从这里读，默认 `scripts/release/signing.json`                  |
| `--out <目录>`                            | 产物放哪，默认 `dist/app`                                                      |
| `--skip-smoke`                            | 不跑冒烟                                                                       |

**签名**：发布流水线从环境变量 `OA_MAC_SIGNING_P12`（p12 的 base64）和 `OA_MAC_SIGNING_P12_PASSWORD` 拿证书，本机用 `--p12` 和 `--p12-password-file`（两个一起给）；p12 只在签名那一刻写进权限 600 的临时文件，签完就删。都没给时，只有本机的 alpha 包 ad-hoc 签并警告：ad-hoc 的身份绑在这一版上，这个包更新不了、授权每次重来，只能自己试用；beta、release 的包没给证书直接失败。签名工具是 rcodesign（版本钉死），第一次用时下载到本机缓存、核过 sha256 才用；下载走 `curl`，要代理时设 `HTTPS_PROXY`。

**大小**：不去掉这两样时 zip 约 368 MB，去掉以后见 0224 的验收记录。

## 钥匙

Mac 版不用苹果开发者证书，用我们自己的一张固定的自签名证书签名。系统靠「包名 + 签名证书」认出这是同一个应用：文件夹、完全磁盘访问这些授权，以及软件自己更新时核对新包，都靠它。所以证书和包名一旦定了就不能换，换了就等于换了一个应用，所有人都要重新授权、手动重装。

| 钥匙                    | 用来                               | 放哪                                      |
| ----------------------- | ---------------------------------- | ----------------------------------------- |
| 现用代码签名证书（p12） | 给每一版软件签名                   | GitHub 的 `publish` 环境 + 加密映像的备份 |
| 备用代码签名证书（p12） | 现用的丢了或泄露了时接班           | **只在加密映像的备份里**，不进 GitHub     |
| 现用清单私钥（Ed25519） | 签发布用的总清单（以后也签插件包） | GitHub 的 `publish` 环境 + 加密映像的备份 |
| 备用清单私钥（Ed25519） | 现用的出事时接班                   | **只在加密映像的备份里**，不进 GitHub     |

- 应用认的签名身份写成「现用证书或备用证书」，软件认的清单公钥也是现用、备用两把。所以任何一把出事，都是让备用的接班，用户那边无感（见[换钥匙](#换钥匙)）。
- 公开的部分（两张证书的 SHA-1 指纹、两把 Ed25519 公钥和钥匙编号）放在仓库的 `scripts/release/signing.json`，签名脚本和软件都从这里读。**私钥一个字都不进任何仓库**；提交前的密钥扫描会查。
- 钥匙不导进任何钥匙串、不加系统信任：签名工具 `rcodesign` 直接读 p12。

## 生成（一次）

在自己的 Mac 上做，大约 5 分钟。

1. 建一个加密磁盘映像，口令自己定，记进密码管理器或者抄在纸上收好：

   ```sh
   hdiutil create -size 50m -fs APFS -encryption AES-256 -volname "OpenAtelier 钥匙" ~/OpenAtelier-keys.dmg
   mkdir -p ~/OpenAtelier-keys
   hdiutil attach -mountpoint ~/OpenAtelier-keys ~/OpenAtelier-keys.dmg
   ```

   `create` 和 `attach` 都在终端里问口令。映像挂在 `~/OpenAtelier-keys`，下面的命令都用这个路径。

2. 在仓库里生成钥匙，参数是映像的挂载点：

   ```sh
   pnpm release:create-keys ~/OpenAtelier-keys
   ```

   - 生成现用、备用两张自签名代码签名证书（RSA 3072，20 年）和两把 Ed25519，按种类放在映像里：`certificates/current/`、`certificates/backup/` 各放 `signing.p12` 和 `p12-password.txt`（随机口令），`index-keys/current/`、`index-keys/backup/` 各放 `index-ed25519-private.pem`。按种类分开放，是因为换钥匙时一次只换一种（见[换钥匙](#换钥匙)）。
   - openssl 生成证书时要先写一个没加密的私钥文件，这个临时文件也在映像里，用完就删，不落到系统盘上。
   - 目录在 Git 仓库里、或者不是空的，脚本直接拒绝，不会覆盖已有的钥匙。
   - 最后打印要进仓库的公开部分，映像里也存了一份 `signing.json`。
   - 中途出错（比如 openssl 报错）时映像里会留下一半，再跑会因为目录不是空的被拒绝：卸下这个映像（`hdiutil detach ~/OpenAtelier-keys`），把 `~/OpenAtelier-keys.dmg` 移进废纸篓，从第 1 步重新建一个。

3. 把打印出来的内容原样存成仓库的 `scripts/release/signing.json`，照常提交合进 `alpha`。
4. 照下一节把现用的两把放进 GitHub，再照[备份](#备份三份)拷三份。全做完再卸下映像：`hdiutil detach ~/OpenAtelier-keys`。

## 放进 GitHub

在映像的挂载点里执行（只放**现用**的；备用的不进 GitHub）：

```sh
cd ~/OpenAtelier-keys
base64 -i certificates/current/signing.p12 | gh secret set OA_MAC_SIGNING_P12 --env publish --repo WolffyCode/OpenAtelier
gh secret set OA_MAC_SIGNING_P12_PASSWORD --env publish --repo WolffyCode/OpenAtelier < certificates/current/p12-password.txt
gh secret set OA_INDEX_SIGNING_KEY --env publish --repo WolffyCode/OpenAtelier < index-keys/current/index-ed25519-private.pem
```

`publish` 环境要先建好，并且只允许 `beta` 分支用：仓库的 Settings › Environments › New environment，名字填 `publish`；在 Deployment branches and tags 里选 Selected branches and tags，只加 `beta`。

## 备份三份

三份都是同一个加密映像文件 `OpenAtelier-keys.dmg`：

1. 生成它的那台 Mac 上那一份；
2. 另一台 Mac 上拷一份；
3. 一个 U 盘，离线收好。

口令只在你自己记得的地方（密码管理器或纸上）。**不放 iCloud，不放任何 Git 仓库。**

## 每半年演练一次

挂上任意一份备份，核完卸下：

```sh
mkdir -p ~/OpenAtelier-keys
hdiutil attach -mountpoint ~/OpenAtelier-keys <那一份备份的 .dmg>
pnpm release:check-keys ~/OpenAtelier-keys
hdiutil detach ~/OpenAtelier-keys
```

它逐把核对：p12 能用口令打开、里面证书和私钥都在，证书指纹跟 `signing.json` 一样、私钥跟证书配对、证书用途是代码签名、证书离过期还有两年以上；Ed25519 私钥能读，公钥和钥匙编号跟 `signing.json` 一样、用私钥签的能用 `signing.json` 里的公钥核过。缺了哪个文件、文件坏了，都记成没过的一项，其余照核。全部通过说明这份备份能用，而且跟软件里认的对得上；有一项不过就以 1 退出，先别动 GitHub 里的机密，照下一节处理。三份备份都要轮着演练到。

## 换钥匙

前提：软件一直认「现用 + 备用」两把，备用的私钥只离线保管。换钥匙都是「让备用的接班，再补一把新的备用」，一次只换一种：清单私钥（Ed25519，`index-keys`）或代码签名证书（`certificates`）。换出来的钥匙放进一个新的加密映像，旧映像整份不再用（里面有出事的那把）。

下面以**清单私钥**丢了或泄露了为例；**换证书**时把命令里的 `index-keys` 换成 `certificates`，第 5 步用证书那两条。

1. 挂上旧映像，核一遍：

   ```sh
   mkdir -p ~/OpenAtelier-keys
   hdiutil attach -mountpoint ~/OpenAtelier-keys ~/OpenAtelier-keys.dmg
   pnpm release:check-keys ~/OpenAtelier-keys
   ```

   要换的那把现用没过不要紧（丢了、坏了正是要换的原因）；同一种的备用、另一种的两把必须全过，不然先找一份能过的备份。

2. 建一个新的空加密映像并挂上：

   ```sh
   hdiutil create -size 50m -fs APFS -encryption AES-256 -volname "OpenAtelier 钥匙" ~/OpenAtelier-keys-new.dmg
   mkdir -p ~/OpenAtelier-keys-new
   hdiutil attach -mountpoint ~/OpenAtelier-keys-new ~/OpenAtelier-keys-new.dmg
   ```

3. 换：

   ```sh
   pnpm release:rotate-keys index-keys ~/OpenAtelier-keys ~/OpenAtelier-keys-new
   ```

   旧映像的 `index-keys/backup/` 拷成新映像的 `index-keys/current/`，新生成一把放进 `index-keys/backup/`，`certificates/` 原样拷过去。屏幕上打印新的公开部分：原来的备用成了 `current`，新生成的是 `backup`，出事的那把不在里面了。

4. 把打印出来的内容原样存成仓库的 `scripts/release/signing.json`，再核一遍新映像，全部通过才往下：

   ```sh
   pnpm release:check-keys ~/OpenAtelier-keys-new
   ```

5. 把 GitHub 里的现用换成新映像的现用（就是原来的备用）。从这一刻起新发的东西用它签，已装的软件本来就认它。

   换清单私钥：

   ```sh
   gh secret set OA_INDEX_SIGNING_KEY --env publish --repo WolffyCode/OpenAtelier < ~/OpenAtelier-keys-new/index-keys/current/index-ed25519-private.pem
   ```

   换证书：

   ```sh
   base64 -i ~/OpenAtelier-keys-new/certificates/current/signing.p12 | gh secret set OA_MAC_SIGNING_P12 --env publish --repo WolffyCode/OpenAtelier
   gh secret set OA_MAC_SIGNING_P12_PASSWORD --env publish --repo WolffyCode/OpenAtelier < ~/OpenAtelier-keys-new/certificates/current/p12-password.txt
   ```

6. 照常提交 `signing.json`、合进 `alpha`、带到 `beta`，发一版软件。从这一版起软件只认新的两把（换证书时，应用认的身份变成「原备用或新备用」）。

7. 卸下两个映像，用新映像替换三份备份，再照[演练](#每半年演练一次)核一次：

   ```sh
   hdiutil detach ~/OpenAtelier-keys
   hdiutil detach ~/OpenAtelier-keys-new
   ```

   本机：把旧的 `~/OpenAtelier-keys.dmg` 移进废纸篓并清空，把 `~/OpenAtelier-keys-new.dmg` 改名成 `~/OpenAtelier-keys.dmg`。另一台 Mac 和 U 盘：拷新的过去，旧的同样移进废纸篓并清空。

**要提前知道的：**

- **两把都丢了**，已装的软件只能手动重装、授权全部重来，所以三份备份和半年演练不能省。
- 每次只换一把，所以跨过一次换钥匙的旧版（中间那版没装）照样能更新；**跨过两次**（两次换钥匙之间一版都没装上）就认不出了，只能手动重装。两次换钥匙之间至少隔几周，让大家先更新过去。
- **换第二次证书时，授权可能要重给**：系统记授权时存的是那一刻应用认的身份，第二次换上的证书不在那时的名单里。那一版的更新说明里写上「文稿、完全磁盘访问可能要重新允许」。
