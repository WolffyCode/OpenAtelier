# 0234 软件图标

> **状态：** 已完成
> **分支：** `feat/mac-app-icon`

## 背景

打包配置的 `mac` 一段没写 `icon`，electron-builder 就用 Electron 自带的默认图标；仓库里也没有任何图标文件。装出来的 OpenAtelier 在程序坞、访达、「关于」窗口里都是 Electron 的图标，跟别的 Electron 应用分不出来。没打包的开发版也一样。beta、alpha、开发版和正式版会同时装在一台电脑上（各自的应用名、包名见 `apps/web/src/desktop-bridge.ts` 的 `RELEASE_IDENTITIES`），图标一样时只能靠名字认。浏览器页面也没有网站图标。

维护者定了软件图标：深色画布底板上紫、青、蓝三张带标题条的卡错开叠着，最前那张亮，一颗项目蓝星芒；通道用底部色带区分——正式版不带，beta 橙、alpha 紫、开发版绿。这一份只把软件图标换进软件；浮岛（侧边栏）上按钮的图标以后跟侧边栏一起做，这次不动。

## 用户场景

1. 用户装好正式版，程序坞、访达、启动台里看到的是 OpenAtelier 自己的图标。
2. 维护者同时装着 OpenAtelier Beta 和自己本机打的 OpenAtelier Alpha，程序坞里看色带就分得出哪个是哪个。
3. 开发者 `pnpm dev:desktop` 打开开发版，程序坞里是带绿色色带的开发版图标，不是 Electron 的。
4. 浏览器里开 OpenAtelier 页面，标签页上有图标。
5. 以后要改图标的人，改 `apps/desktop/icons/` 下的 SVG，跑一条命令重新生成成品。

## 验收标准

- [x] 打包时按这次的通道挑图标：正式版、beta、alpha 各用自己那份 `.icns`，挑法直接用通道名，不另起一张通道和图标的对照表。
- [x] 打出来的应用包里，`Info.plist` 的 `CFBundleIconFile` 指到 `Contents/Resources/` 下的 `.icns`，内容跟这个通道的那份一字节不差。
- [x] 打包检查多一条：没写 `CFBundleIconFile`、指到的文件不在、或者是别的通道的图标，这一条不过，包不交出去。
- [x] 没打包的开发版启动后程序坞图标换成开发版那张；图标读不出来时不设空图，记一条错误，留着默认图标。
- [x] 每个通道的 `.icns` 里 macOS 要的十个尺寸都在，三个通道互不相同；开发版的 PNG 是 1024 见方。
- [x] 浏览器页面的构建产物里带着网站图标，`index.html` 的头里指着它。
- [x] `pnpm release:app-icons` 从 SVG 母版重新生成全部成品；在没改母版时跑，生成的文件跟提交的一字节不差。
- [x] `docs/releasing.md` 写明图标放在哪、每个文件是什么、怎么重新生成；打包检查的清单里加上图标这一条。
- [x] 浮岛的图标、`plugins/*` 一处都不改。

## 已定的默认

维护者已经确认了要做这件事和图标本身；下面这些是实现时按推荐定的：

- **母版和成品都入库，打包不现生成。** 每个通道的目录里放三份 SVG 母版（大图、简化版、不带投影的简化版）和生成好的 `.icns`（开发版是 PNG）。色带上的通道名用系统字体画，换一台机器画出来会有细微差别；打包机上也不用装 Chromium 去画图标。以提交的成品为准。
- **目录名就是通道名**：`apps/desktop/icons/{release,beta,alpha}/`，加一个开发版的 `dev/`。打包按 `app.json` 里的 `channel` 拼路径，布局只写在 `apps/desktop/src/app-icons.ts` 一处，打包脚本、生成脚本、主进程都从那里取。
- **16、32 点用简化版**：两张卡、标题条加粗、没有点阵和星芒，色带只留颜色不写字。其中 16、32 像素那几张（16 点、16 点 @2x、32 点）不带投影和玻璃边、只描一圈淡边，64 像素那张（32 点 @2x）带。
- **开发版只设程序坞图标**：用 `app.dock.setIcon`。系统的「关于」面板默认取应用当前的图标，开发版跟着显示开发版那张，不另外设；打包的版本用应用包自己的图标，不调这个。
- **网站图标用正式版**：浏览器页面不分通道，用正式版简化版的 32 像素图（标签页上是 16 点，视网膜屏上 32 像素），PNG。
- **测试包**（`pnpm package:app --test`）跟着它的通道走，不单做一套。
- **SVG 里的通道名不转成路径**：转路径要另装字体工具；成品已经入库，母版只在重新生成时用。

## 验收记录

| 验收标准                                      | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按通道挑图标，不另起对照表                    | `scripts/release/package-app.ts` 用 `releaseIconOf(info.channel)`，路径按通道名拼（`apps/desktop/src/app-icons.ts`）。本机打了三个包：`pnpm package:app`（alpha，ad-hoc）、`pnpm package:app --test --version 0.0.9-beta` 和 `--version 0.0.9-release`（现生成的一次性测试钥匙，`--skip-smoke`，产物在临时目录），各自 Resources 里的 `icon.icns` 用 `cmp` 比，跟对应通道那份一字节不差；用 `sips` 从包里取出图标看过，正式版不带色带、beta 橙、alpha 紫                      |
| `CFBundleIconFile` 指到包里的 .icns、内容一样 | 上面三个包 `plutil -extract CFBundleIconFile` 都是 `icon.icns`，打包检查「Info.plist 指到的软件图标在包里，是这个通道的那份」三个包都通过                                                                                                                                                                                                                                                                                                                                     |
| 打包检查多一条，挑错、没写、不在都不过        | `scripts/release/package-checks.test.ts`「软件图标（需求 0234）」6 条：对的通道过、不写扩展名过、别的通道的不过、没写 `CFBundleIconFile` 不过、文件不在不过、带目录的不过；假应用包放在带中文和空格的目录下                                                                                                                                                                                                                                                                   |
| 开发版程序坞是开发版图标，读不出来不设空图    | 成功的那半条是间接验的：`tests/desktop/launch.spec.ts`「开发版程序坞图标那张 PNG 主进程的 Electron 读得出来、1024 见方（需求 0234）」在主进程里用同一个 `devIconFile()` 读，Electron 读出来不是空图，所以 `apps/desktop/src/main.ts` 的 `useDevDockIcon` 会走到 `app.dock.setIcon`；Electron 的 dock 没有读回图标的接口，程序坞上实际设了什么没有测到，测试里窗口不显示、不进程序坞，也没在屏幕上看。失败的那半条（读出空图就记错误、直接返回，不设空图）只读过代码，没有测试 |
| 十个尺寸都在、三个通道互不相同、开发版 1024   | `apps/desktop/src/app-icons.test.ts`：三个通道各用 `iconutil -c iconset` 拆开核十个文件名，三份内容互不相同，开发版 PNG 头里宽高都是 1024                                                                                                                                                                                                                                                                                                                                     |
| 网站图标进产物、页面头里指着它                | `apps/web/build.test.ts`「网站图标随产物带上，页面头里指着它（需求 0234）」：产物的 `index.html` 有 `<link rel="icon" … href="./favicon.png" />`，产物里的 `favicon.png` 跟 `apps/web/public/favicon.png` 一样                                                                                                                                                                                                                                                                |
| 重新生成跟提交的一样                          | 在提交的母版上跑 `pnpm release:app-icons` 两遍，`git status` 干净：三份 .icns、开发版 PNG、网站图标都一字节不差                                                                                                                                                                                                                                                                                                                                                               |
| 文档                                          | `docs/releasing.md`「打包」第 6 步加了图标这一条，另加「软件图标」一段：放在哪、每个文件是什么、怎么重新生成、为什么以提交的成品为准；`docs/architecture.md` 的 `apps/desktop` 一行加了 `icons/`                                                                                                                                                                                                                                                                              |
| 浮岛图标、`plugins/*` 不改                    | `git diff --stat origin/alpha...HEAD` 里没有 `packages/workbench/` 和 `plugins/` 下的文件                                                                                                                                                                                                                                                                                                                                                                                     |

Mac 客户端：`pnpm test:desktop` 跑了 `launch`、`settings`、`shortcuts`、`window-chrome` 四组，13 条全过。
