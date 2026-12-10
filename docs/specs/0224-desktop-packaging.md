# 0224 Mac 打包和签名

> **状态：** 已完成（瘦身那一条还差主人在开发版和测试包里各开一次 Claude 对话的人工确认）
> **分支：** `feat/desktop-packaging`

## 背景

第一次 beta 要发 Mac 版。现在没有打包：Mac 客户端用 Electron 自带的 Node 直接跑仓库里的 TS 源码，host 从仓库目录 `import()` 插件的源码，装好的应用里这些都没有。`apps/desktop` 装了 electron-builder，但没有配置、没有脚本。

签名不用苹果开发者证书，用固定的自签名证书（0229 生成）：系统靠「包名 + 签名证书」认同一个应用，授权和自更新核对新包都靠它。Apple 的 codesign 不认没被系统信任的自签名身份，签名改用 rcodesign，直接读 p12，不碰钥匙串。

## 用户场景

1. 维护者在本机跑 `pnpm package:app`：几分钟后得到一个签好、核过、冒过烟的 zip，屏幕上打印版本、大小和 sha256；整个过程不弹任何窗口和系统框。
2. 发布流水线在 GitHub 的 macOS 机器上跑同一条命令，证书从环境变量来，签出来的应用认「现用或备用证书」。
3. 维护者手头没有证书，照样能打本机的 alpha 包自己试用：签成 ad-hoc，并清楚地警告这个包更新不了。beta、release 的包没给证书就直接失败，不会打出一个装上以后更新不了的包。
4. 打出来的包少了什么、开关不对、签名身份不对，打包直接失败，并说清是哪一项。

## 验收标准

- [x] `pnpm package:app` 依次：构建页面并写出 `app.json` → 把 host 和主进程各打成 JS（出厂插件的清单和两半静态编进 host）→ electron-builder 只出目录、不签名 → 放进照锁文件装的内部引擎 `node_modules` → 签名 → 打包检查 → zip → 无窗口冒烟（没过就删掉 zip）→ 打印版本、大小、sha256。
- [x] 瘦身（维护者 2026-12-10 定，从源头不要，不装了再删）：Claude SDK 按平台自带的 claude 原生程序在仓库根的 `pnpm-workspace.yaml` 里用 `ignoredOptionalDependencies` 不装，开发版和安装包里都没有；node-pty 里不是 darwin-arm64 的文件在拷进应用包时按声明的排除规则不拷。不改 `plugins/*`。打包检查核这两样不在，引擎直接依赖的包、Claude SDK 的 JS 部分、node-pty 本平台的原生模块都在。
- [x] 装好的应用里，主进程从 `Contents/Resources/app/web/` 读页面和 `app.json`，用 `Contents/Resources/app/host/host.js` 拉起 host；host 装得上全部出厂插件，内部引擎从应用包里的 `node_modules` 找到自己的包。
- [x] `Info.plist` 的 `CFBundleShortVersionString`、`CFBundleVersion` 都是三段，等于 `app.json` 版本的三段；包名、应用名按 `app.json` 的身份；带文稿、桌面、下载文件夹的用途说明。
- [x] 给了证书（环境变量 `OA_MAC_SIGNING_P12`、`OA_MAC_SIGNING_P12_PASSWORD`，或 `--p12`、`--p12-password-file`）就用 rcodesign 正式签：应用认的身份是「包名 + `signing.json` 里现用或备用证书」，只写给主程序；Helper 没写 `CFBundleExecutable` 的签名前补上；不用时间戳服务器。p12 只在签名时写进 600 的临时文件，签完删掉。`--p12` 和 `--p12-password-file` 要一起给，环境变量给了 p12 也要给口令，不然报错。没给证书时只有 alpha 包 ad-hoc 签并警告；beta、release 在签之前就失败。
- [x] 打包检查（哪条不过打包就失败）：两个版本号、包名、每个 Helper 的 `CFBundleExecutable`；Electron 开关 `runAsNode` 开、`cookieEncryption` 关；codesign 严格校验过；正式签名的身份跟预期一字不差；zip 里没有 `__MACOSX`。
- [x] zip 用 `ditto -c -k --norsrc --noextattr --noqtn --keepParent` 打，保住框架里的符号链接。
- [x] 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），90 秒内 host 起好、没有插件起不来，然后让它退出：30 秒内不退就强杀并算没过；退出后 10 秒内这个应用包里起的进程（Helper、host、引擎）都要停掉，还留着的强杀掉并算没过。只认这个应用包路径下的进程，不碰别的。
- [x] `--empty-shell` 打空壳版：页面和 host 都一个插件不编进去，照样打包、签名、冒烟过。`--test` 打测试包，`--version` 指定版本号。
- [x] rcodesign 版本钉死，第一次用时下载、核 sha256 再用，放本机缓存；sha256 对不上就不用。
- [x] `docs/releasing.md` 写清怎么打包、选项、签名从哪来、检查什么。

## 设计

动到了 `host-core` 的导出：多了 `packagedCandidateOf` 和类型 `PackagedPlugin`。

- **为什么要它**：打包后没有仓库目录，host 不能再按目录读插件。构建时生成一张表（清单原样内联、两半静态 `import`），入口 `apps/host/src/packaged-main.ts` 把每一项交给 `packagedCandidateOf` 换成候选。清单的校验、「id 跟出厂项对不上算写错」都跟从仓库读的那条路共用一份（`readingOfBundled`），不另写。
- **为什么内部引擎不编进 host.js**：它要从磁盘上找自己的包、用同一个程序起后台进程，只能以包的形式放在 `node_modules` 里；其余依赖（cordis、ws、zod 这些）都编进去。用 `pnpm deploy` 照锁文件装、扁平布局，版本跟开发时一样。
- **为什么 electron-builder 之后再放 `node_modules`**：它拷附加资源时会跳过 `node_modules`。
- **瘦身：不要什么、怎么不要、为什么、风险**（维护者 2026-12-10 定；按「改在根上」从源头不要，不装了再删）：
  - 不去掉时 zip 约 368 MB，其中 Claude SDK 带的 `claude` 原生程序一个文件就 339 MB（SDK 把各平台的原生程序做成可选依赖，pnpm 只装本平台那一份）。claude 从 PATH 找，以后模型提供方配置文件可以指定本地命令的路径，SDK 自带的那份用不上。
  - **怎么不要**：仓库根的 `pnpm-workspace.yaml` 加 `ignoredOptionalDependencies: ['@anthropic-ai/claude-agent-sdk-*']`（pnpm 11 只认写在这里，不再读根 `package.json` 的 `pnpm` 字段）。**这一条改的是全仓库的依赖配置**：合进 alpha 以后，每个 worktree 下次 `pnpm install` 都不再装它（锁文件里也没有了），开发版、测试、安装包都一样。
  - node-pty 里还带着 Windows、Linux、Intel Mac 的预编译文件，约 25 MB；它运行时只按 `prebuilds/<平台>-<架构>` 加载本平台那一份，`third_party` 是 Windows 的控制台组件。pnpm 装包时没有按平台挑文件的设置，所以在拷进应用包这一步按 `scripts/release/engine-modules.ts` 里声明的排除规则（`EXCLUDED_FROM_PACKAGE`）不拷；开发版里照旧在，不影响。
  - 风险：①上面的结论来自读引擎的代码，要靠维护者在开发版和打出来的包里各开一次 Claude 对话确认，再跑一遍引擎契约测试；②真出问题只影响 Claude 对话，Codex、画布、文件不受影响。
  - 语音识别组件和 typescript 这次不动。
- **冒烟只认这个应用包里的进程**：主进程、Helper、host、引擎用的都是包里的程序（host 和引擎经 `ELECTRON_RUN_AS_NODE` 用同一个程序），按 `ps` 里的命令路径是不是在这个包的 `Contents/` 下认；包在这次打包的临时目录里，路径不会跟别人的撞。
- **zip 先打、冒烟后跑，冒烟没过删 zip**：zip 是从刚核过签名的包打的，冒烟要真的运行应用，先打 zip 就不担心运行时往包里写了什么。
- **复审建议里没做的**（41a2bcd1，2026-12-10）：
  - 「等引擎报起好了再算冒烟过，不靠日志里的『次失败』」：引擎起没起好只在 host 的插件状态里，要带凭据连 host 的接口才看得到，冒烟脚本现在不连 host；只看锁文件和失败日志，插件晚一点才失败时可能漏掉。等 0225 给 host 加更新服务时，冒烟改成连 host 问插件状态，一起做。
  - 「id → 插件目录复用 `scripts/lib/plugin-repository`」：那里没有这条规则；这条规则和入口文件的约定归 `host-core` 的 `plugin-candidates.ts`，`bundles.ts` 里另写了一份。根目录的脚本不依赖 `host-core`，要复用就得改根 `package.json` 和锁文件（影响所有 worktree），不在这次的修改范围；插件改成从安装目录读（插件机制第 ③ 步之后）时一起收成一份。
  - 「`PackagedPlugin` 的可选字段写法统一」：它照 `PluginCandidate` 的写法（`loadShared?:`、`loadHost: … | undefined`），一一对应换成候选；要改得两个一起改，`PluginCandidate` 不在这次范围。
- **缺一条人工检查（0182 记过来的）**：host 不删 `ELECTRON_RUN_AS_NODE`，引擎起外部命令时会删掉它。打出来的包里开终端、跑一次 agent 的 CLI，看子进程环境里没有这个变量；冒烟只看得到引擎起得来。首发装包时人工看一次。
- **考虑过没选**：①electron-builder 自己签名：它走 Apple 的 codesign，不认没被信任的自签名身份；②把整个仓库的 `node_modules` 带进去：几个 G，还带着开发依赖；③主进程继续跑 TS 源码：装好的应用里没有源码。

## 验收记录

| 验收标准                     | 怎么验的                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 整条打包流程                 | 本机跑了三遍 `pnpm package:app`：ad-hoc 一遍；用 `pnpm release:create-keys` 现生成的测试证书经 `--p12` 正式签一遍；经环境变量给备用证书、加 `--empty-shell` 一遍。三遍都打完、检查全过、冒烟过，打印版本 `0.0.0-alpha+<提交号>`、zip 约 368 MB 和 sha256                                                                                                     |
| 装好的应用的路径、插件都装上 | 冒烟：host 起好、日志里没有插件起不来（引擎从应用包里的 `node_modules` 找到包）；打包前单跑打好的 `host.js` 时引擎报找不到包，说明冒烟这一条确实验得出来                                                                                                                                                                                                     |
| 静态插件表                   | `scripts/release/bundles.test.ts`「打进 host 的出厂插件表……」「空壳版的表是空的」；`packages/host-core/src/plugins/plugin-candidates.test.ts`「打包进 host 的出厂插件」两条                                                                                                                                                                                  |
| Info.plist                   | 打包检查前三项（三遍都过）                                                                                                                                                                                                                                                                                                                                   |
| 签名                         | `scripts/release/sign-app.test.ts`：认的身份是「包名 + 现用或备用」、备用证书签的被旧版认、别的证书签的被拒、本机的 alpha 包 ad-hoc 只绑这一版、Helper 补 `CFBundleExecutable`、「beta / release 的包没给证书就拒绝，不 ad-hoc 签」；三遍打包的签名检查。缓存里没有 rcodesign 时签名那一组跳过，报告里能看到标题「签名（要缓存里的 rcodesign，没有就跳过）」 |
| p12 参数要成对               | 代码核对：`--p12` 和 `--p12-password-file` 只给一个、环境变量只给 p12 不给口令，打包在开头就报错退出                                                                                                                                                                                                                                                         |
| 打包检查                     | `scripts/release/package-checks.test.ts`：开关按字节读、找不到记号就报错、我们这一版 Electron 是 runAsNode 开 cookieEncryption 关；带扩展属性的 zip 不过                                                                                                                                                                                                     |
| zip                          | 打包检查「zip 里没有 __MACOSX」（三遍 0 条）                                                                                                                                                                                                                                                                                                                 |
| 无窗口冒烟                   | 三遍都过；跑完 `pgrep` 查过没有留下应用、host、引擎进程。复审后改成脚本自己查、强杀、算没过（`processesUnder`、`quitApp`），冒烟没过删 zip：在 0183 分支上 ad-hoc 打了一遍，第一遍撞到 host 的锁文件刚建好还没写完（读到空文件就报错），冒烟按新规矩算没过、zip 删了、没有包里的进程留下；改成「锁文件读不出就下一轮再读」后再打一遍，冒烟过，zip 209.6 MB   |
| 空壳版、测试包、指定版本     | 空壳版那一遍；`--test`、`--version` 经 `apps/web/build.test.ts` 的「测试构建的 app.json 认测试变量」「打包时指定的版本号决定通道和身份」验                                                                                                                                                                                                                   |
| rcodesign 钉版本、核 sha256  | 用空的临时缓存目录（`XDG_CACHE_HOME`）调一次 `ensureRcodesign()`：经代理下载、核过 sha256、解出 0.29.0                                                                                                                                                                                                                                                       |
| 瘦身：自带的 claude 不装     | `pnpm-workspace.yaml` 加了 `ignoredOptionalDependencies` 以后，锁文件里没有 `claude-agent-sdk-darwin-arm64`，开发版的依赖里 Claude SDK 也解析不到它；`pnpm check:engine`（真实引擎、本机真实的 claude 和 codex）107 条全过，没有哪条用到自带的那份；维护者在开发版和测试包里各开一次 Claude 对话（待验）                                                     |
| 瘦身：node-pty 别平台的不拷  | `scripts/release/engine-modules.test.ts`：排除规则逐条、拷进应用包以后只剩本平台、自带的 claude 装上了会报、少了引擎用得到的会报                                                                                                                                                                                                                             |
| 瘦身后的包                   | 在 0183 分支（含 0224）上用测试证书打了一遍：打包检查全过（含「自带的 claude 没装」「node-pty 只留 darwin-arm64」「引擎直接依赖的包和 Claude SDK 都在」「node-pty 的 darwin-arm64 原生模块在」），冒烟过，zip 从 368 MB 降到 209.6 MB                                                                                                                        |
| 文档                         | `docs/releasing.md` 的「打包」一节                                                                                                                                                                                                                                                                                                                           |
