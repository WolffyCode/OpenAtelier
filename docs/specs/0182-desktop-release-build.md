# 0182 正式构建：版本号、app.json 和按通道定的应用身份

> **状态：** 进行中
> **分支：** `feat/desktop-release-build`

## 背景

第一次 beta 要打包发版、让装好的应用自己更新。现在软件的版本号是根 `package.json` 写死的 `0.0.0` 加分支和提交号，而且 host 启动时、页面构建时各拼一份；装好的应用里没有仓库，host 的那份拼不出来。版本号也不会随合并往上涨，更新机制没法比新旧。

Mac 客户端的名字和数据目录只分「打包了 / 没打包」：beta 和以后的正式版会共用一个数据目录。同一个账号能同时开两个客户端，装更新时没法判断有没有别的窗口开着。另外还有两处打包前要先改的：host 一启动就删 `ELECTRON_RUN_AS_NODE`，引擎用 host 自己的程序起后台进程，打包后那个进程会变成又一个 Electron 应用；模型密钥放在 host 数据目录的 `secrets/` 里，目录权限没收紧。

本需求只管构建出来的东西对不对；打包、签名、zip 在 0224。

## 用户场景

1. 维护者在 `alpha` 上合了一个修复、一个新功能，带到 `beta` 打包：版本号自动从 `0.0.0` 涨成 `0.1.1-beta`，不用手改任何文件；同一个提交在哪台机器上打都是这个号。
2. 维护者在功能分支上本机打了一个包：版本号是 `0.1.1-alpha+<提交号>`，应用叫「OpenAtelier Alpha」，数据跟 beta 分开放。
3. 用户装的是 beta：应用叫「OpenAtelier Beta」，host 数据在 `~/.openatelier-beta`；以后的正式版叫「OpenAtelier」，数据在 `~/.openatelier`，两个可以同时装。
4. 用户已经开着 OpenAtelier，又在访达里双击了一次：不会开出第二个，原来那个窗口回到前面。
5. 用户在「关于」里看到的版本、host 认的版本、页面里的版本是同一个。

## 验收标准

- [ ] 软件版本号按 Git 历史算：起点大版本标签 `major/app@<n>` 是 `n.0.0`；之后 `alpha` 第一父链上每个改到软件的提交涨一次，`feat` 涨第二位、第三位归零，其余涨第三位；分支上的中间提交、只改测试和文档的提交不涨；还没有起点标签时是 `0.0.0`。同一个提交算几次都一样。
- [ ] 「什么算改到软件」的路径规则在单测里钉死，改它测试就红；`docs/releasing.md` 写明「一个大版本里不改，要改就同时打新的大版本标签」。
- [ ] `beta` 分支上构建的版本号是 `<三段>-beta`，不带提交号；别的分支是 `<三段>-alpha+<提交号前 8 位>`。
- [ ] 页面构建时在产物旁边写出 `app.json`：格式号、版本、通道、提交号、构建时间、按通道定的应用身份（名字、包名、host 数据目录名）、插件接口级别、画布存储的格式号、是不是测试构建。页面里的版本号跟它一样。测试构建是测试构建，正式构建不是。打测试包时可以用 `OPENATELIER_APP_VERSION` 指定版本号，通道和身份跟着它走。
- [ ] Mac 客户端从 `app.json` 读版本和身份：打包的按身份定应用名、窗口数据目录和 host 数据目录；没打包的开发版照旧用「OpenAtelier Dev」和 `~/.openatelier-dev`；`app.json` 读不出就启动失败，不猜。
- [ ] 拉起 host 的一方（Mac 客户端、`pnpm dev:web`）把版本经 `OPENATELIER_APP_VERSION` 交给 host；host 记进锁里、报给页面的就是它；没人给时是 `0.0.0-alpha`；读完从环境里删掉。host 不再自己调 git 拼版本，页面构建也不再自己拼。
- [ ] host 不再删 `ELECTRON_RUN_AS_NODE`，别的没用的 `OPENATELIER_*` 照旧删。
- [ ] 同一个数据目录只开一个 Mac 客户端：后开的那个直接退出，先开的窗口回到前面。
- [ ] 「关于 OpenAtelier」面板写应用名、版本和提交号。
- [ ] host 启动时把 `secrets/` 收成 700（没有就建）；里面的文件别人能读写就记一条警告，不替它改。

## 设计

动到了 `host-core` 的启动（`createHost` 里收紧 `secrets/`，不改导出）和 `@openatelier/host/launcher` 的选项（`LocalHostOptions` 多了必填的 `appVersion`）。

- **版本号只算一处**：`scripts/release/versions.ts`。开发脚本（`scripts/dev-web.ts`）直接调它；页面构建（`apps/web/vite.config.ts`）调它的命令 `pnpm release:app-version`（`scripts/release/app-version.ts`，打一行 JSON）拿版本号和提交号——依赖边界门禁不许 `apps/web` 用相对路径引 `scripts/`，跟原来调 git 一样调命令；装好的应用不调 git，读 `app.json`。以后插件按同一个函数、各自的路径规则算。
- **`app.json` 跟页面产物放在一起**，主进程不管开发版还是打包版都从页面目录读这一个文件，路径只有一种算法。格式（文件名、字段、读的校验）在 `apps/web/src/desktop-bridge.ts`，这是页面和主进程之间本来就有的约定模块，主进程能轻量引入；怎么填在 `apps/web/src/boot/app-info.ts`，它要引入插件接口级别和存储格式号，只在构建时跑。
- **host 的版本由拉起方给**，不读文件：拉起方本来就要定数据目录、端口，版本跟着一起给最简单；测试入口和直接跑入口不给，就是开发版的号。
- **应用身份按通道查表**，包名定了永远不改。没打包的开发版不查表，用主进程里自己的名字，跟现在一样。本机打的 alpha 包单独一套身份，不跟 beta 抢数据目录。
- **考虑过没选**：①版本号继续写在根 `package.json`、手动改：每次发版要记得改，并行的分支会撞；②host 打包后读 `app.json`、开发版继续调 git：两套逻辑，正是现在要去掉的；③身份放在主进程里按通道查：打包脚本也要用（产品名、包名），两边各写一份迟早对不上。

## 验收记录

| 验收标准                          | 怎么验的                                                                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按 Git 历史算版本号               | `scripts/release/versions.test.ts`「还没有大版本标签时是 0.0.0」「起点之后：开发需求涨第二位、别的涨第三位，不改软件的不涨，分支上的中间提交不算」「打了新的大版本标签就从 n.0.0 重新算」「同一个提交算几次都一样」                               |
| 路径规则钉死、文档写明            | 同上「钉住当前这一份」和逐条路径用例；`docs/releasing.md` 的「版本号」一节                                                                                                                                                                        |
| beta 不带提交号、别的带           | 同上「alpha 带提交号」「beta 分支上不带提交号」                                                                                                                                                                                                   |
| 页面构建写出 `app.json`           | `apps/web/build.test.ts`「产物旁边写着 app.json」「测试构建的 app.json 认测试变量」「打包时指定的版本号决定通道和身份」                                                                                                                           |
| 主进程读 `app.json`、按身份定目录 | `tests/desktop/local-host.spec.ts`「主进程把 app.json 里的版本交给 host」；开发版的名字和目录照旧，`tests/desktop/launch.spec.ts` 等原有用例照常过（数据目录给了 `OPENATELIER_HOME` 时的路径没变）；打包版的身份在 0224 打出包后验                |
| 版本经环境变量交给 host           | `apps/host/src/environment.test.ts`「没给 OPENATELIER_HOME 时……」「给了就用给的」「删掉这次不用的……」；`apps/host/src/launcher.test.ts`「版本不同就请它退出」（锁里记的是启动器给的版本）；`plugins.test.ts`、`host-process.test.ts` 用开发版的号 |
| 不删 `ELECTRON_RUN_AS_NODE`       | `apps/host/src/environment.test.ts`「删掉这次不用的 OPENATELIER_*、读过的窗口凭据、安全模式和版本号；ELECTRON_RUN_AS_NODE 和别的变量不动」                                                                                                        |
| 只开一个                          | `tests/desktop/launch.spec.ts`「同一个数据目录再开一个：后来的那个直接退出，先开的窗口还在」                                                                                                                                                      |
| 关于面板                          | 代码核对：`app.setAboutPanelOptions` 用 `app.json` 的名字、版本、提交号（面板只能人眼看，不在维护者屏幕上弹窗，留到首发装包时顺带看）                                                                                                             |
| `secrets/` 收紧                   | `packages/host-core/src/fs/secure-secrets-directory.test.ts` 三条                                                                                                                                                                                 |
