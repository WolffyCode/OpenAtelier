# 0224 Mac 打包和签名

> **状态：** 进行中
> **分支：** `feat/desktop-packaging`

## 背景

第一次 beta 要发 Mac 版。现在没有打包：Mac 客户端用 Electron 自带的 Node 直接跑仓库里的 TS 源码，host 从仓库目录 `import()` 插件的源码，装好的应用里这些都没有。`apps/desktop` 装了 electron-builder，但没有配置、没有脚本。

签名不用苹果开发者证书，用固定的自签名证书（0229 生成）：系统靠「包名 + 签名证书」认同一个应用，授权和自更新核对新包都靠它。Apple 的 codesign 不认没被系统信任的自签名身份，签名改用 rcodesign，直接读 p12，不碰钥匙串。

## 用户场景

1. 维护者在本机跑 `pnpm package:app`：几分钟后得到一个签好、核过、冒过烟的 zip，屏幕上打印版本、大小和 sha256；整个过程不弹任何窗口和系统框。
2. 发布流水线在 GitHub 的 macOS 机器上跑同一条命令，证书从环境变量来，签出来的应用认「现用或备用证书」。
3. 维护者手头没有证书，照样能打包自己试用：签成 ad-hoc，并清楚地警告这个包更新不了。
4. 打出来的包少了什么、开关不对、签名身份不对，打包直接失败，并说清是哪一项。

## 验收标准

- [ ] `pnpm package:app` 依次：构建页面并写出 `app.json` → 把 host 和主进程各打成 JS（出厂插件的清单和两半静态编进 host）→ electron-builder 只出目录、不签名 → 放进照锁文件装的内部引擎 `node_modules` → 签名 → 打包检查 → zip → 无窗口冒烟 → 打印版本、大小、sha256。
- [ ] 装好的应用里，主进程从 `Contents/Resources/app/web/` 读页面和 `app.json`，用 `Contents/Resources/app/host/host.js` 拉起 host；host 装得上全部出厂插件，内部引擎从应用包里的 `node_modules` 找到自己的包。
- [ ] `Info.plist` 的 `CFBundleShortVersionString`、`CFBundleVersion` 都是三段，等于 `app.json` 版本的三段；包名、应用名按 `app.json` 的身份；带文稿、桌面、下载文件夹的用途说明。
- [ ] 给了证书（环境变量 `OA_MAC_SIGNING_P12`、`OA_MAC_SIGNING_P12_PASSWORD`，或 `--p12`、`--p12-password-file`）就用 rcodesign 正式签：应用认的身份是「包名 + `signing.json` 里现用或备用证书」，只写给主程序；Helper 没写 `CFBundleExecutable` 的签名前补上；不用时间戳服务器。p12 只在签名时写进 600 的临时文件，签完删掉。没给证书就 ad-hoc 签并警告。
- [ ] 打包检查（哪条不过打包就失败）：两个版本号、包名、每个 Helper 的 `CFBundleExecutable`；Electron 开关 `runAsNode` 开、`cookieEncryption` 关；codesign 严格校验过；正式签名的身份跟预期一字不差；zip 里没有 `__MACOSX`。
- [ ] zip 用 `ditto -c -k --norsrc --noextattr --noqtn --keepParent` 打，保住框架里的符号链接。
- [ ] 无窗口冒烟：用临时数据目录打开打好的应用（窗口不显示、不进程序坞），90 秒内 host 起好、没有插件起不来，然后让它退出，不留进程。
- [ ] `--empty-shell` 打空壳版：页面和 host 都一个插件不编进去，照样打包、签名、冒烟过。`--test` 打测试包，`--version` 指定版本号。
- [ ] rcodesign 版本钉死，第一次用时下载、核 sha256 再用，放本机缓存；sha256 对不上就不用。
- [ ] `docs/releasing.md` 写清怎么打包、选项、签名从哪来、检查什么。

## 设计

动到了 `host-core` 的导出：多了 `packagedCandidateOf` 和类型 `PackagedPlugin`。

- **为什么要它**：打包后没有仓库目录，host 不能再按目录读插件。构建时生成一张表（清单原样内联、两半静态 `import`），入口 `apps/host/src/packaged-main.ts` 把每一项交给 `packagedCandidateOf` 换成候选。清单的校验、「id 跟出厂项对不上算写错」都跟从仓库读的那条路共用一份（`readingOfBundled`），不另写。
- **为什么内部引擎不编进 host.js**：它要从磁盘上找自己的包、用同一个程序起后台进程，只能以包的形式放在 `node_modules` 里；其余依赖（cordis、ws、zod 这些）都编进去。用 `pnpm deploy` 照锁文件装、扁平布局，版本跟开发时一样。
- **为什么 electron-builder 之后再放 `node_modules`**：它拷附加资源时会跳过 `node_modules`。
- **考虑过没选**：①electron-builder 自己签名：它走 Apple 的 codesign，不认没被信任的自签名身份；②把整个仓库的 `node_modules` 带进去：几个 G，还带着开发依赖；③主进程继续跑 TS 源码：装好的应用里没有源码。

## 验收记录

| 验收标准                     | 怎么验的                                                                                                                                                                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 整条打包流程                 | 本机跑了三遍 `pnpm package:app`：ad-hoc 一遍；用 `pnpm release:create-keys` 现生成的测试证书经 `--p12` 正式签一遍；经环境变量给备用证书、加 `--empty-shell` 一遍。三遍都打完、检查全过、冒烟过，打印版本 `0.0.0-alpha+<提交号>`、zip 约 368 MB 和 sha256 |
| 装好的应用的路径、插件都装上 | 冒烟：host 起好、日志里没有插件起不来（引擎从应用包里的 `node_modules` 找到包）；打包前单跑打好的 `host.js` 时引擎报找不到包，说明冒烟这一条确实验得出来                                                                                                 |
| 静态插件表                   | `scripts/release/bundles.test.ts`「打进 host 的出厂插件表……」「空壳版的表是空的」；`packages/host-core/src/plugins/plugin-candidates.test.ts`「打包进 host 的出厂插件」两条                                                                              |
| Info.plist                   | 打包检查前三项（三遍都过）                                                                                                                                                                                                                               |
| 签名                         | `scripts/release/sign-app.test.ts`：认的身份是「包名 + 现用或备用」、备用证书签的被旧版认、别的证书签的被拒、ad-hoc 只绑这一版、Helper 补 `CFBundleExecutable`；三遍打包的签名检查                                                                       |
| 打包检查                     | `scripts/release/package-checks.test.ts`：开关按字节读、找不到记号就报错、我们这一版 Electron 是 runAsNode 开 cookieEncryption 关；带扩展属性的 zip 不过                                                                                                 |
| zip                          | 打包检查「zip 里没有 __MACOSX」（三遍 0 条）                                                                                                                                                                                                             |
| 无窗口冒烟                   | 三遍都过；跑完 `pgrep` 查过没有留下应用、host、引擎进程                                                                                                                                                                                                  |
| 空壳版、测试包、指定版本     | 空壳版那一遍；`--test`、`--version` 经 `apps/web/build.test.ts` 的「测试构建的 app.json 认测试变量」「打包时指定的版本号决定通道和身份」验                                                                                                               |
| rcodesign 钉版本、核 sha256  | 用空的临时缓存目录（`XDG_CACHE_HOME`）调一次 `ensureRcodesign()`：经代理下载、核过 sha256、解出 0.29.0                                                                                                                                                   |
| 文档                         | `docs/releasing.md` 的「打包」一节                                                                                                                                                                                                                       |
