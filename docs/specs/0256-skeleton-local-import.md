# 0256 插件机制骨架：本地导入

> **状态：** 已完成
> **分支：** `feat/skeleton-local-import`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件除了从总清单装，还能从这台电脑上的一个插件包导入：个人插件这一版不进总清单，导入是装它的唯一一条路；官方插件也能拿下载好的包导入（《插件机制代码架构设计》第 10.9 节，业务机制第五稿第 5.2 节，《插件机制实现方案》块 F 的 K10）。

需求 0254 把装的那一套做好了：`PluginOperations`、一台主机一个的 `OperationQueue`、整包核（`installProblems`、`brokenPlugins`）、确认卡（`confirmCardOf`）、等确认的卡和确认前再核（`PendingCards`）、插件列表和提示。内核服务 `openatelier.shell/plugins` 的 `importLocal` 还回「这一版还没有」（`packages/host-core/src/plugins/plugins-remote.ts`）。

这份把导入接上，只在入口那一层跟在线装不同：

- 包从哪来：这台主机上的一个文件（`{ kind: 'path', path }`），不下载，没有总清单条目可对照；
- 签名和身份：有我们的签名算官方，没有算个人；`openatelier.` 开头没签名、系统插件一律拒（K2 的 `verifyPluginPackage` 已经这样核，这份照用）；
- 跟已装的比出七种结果，各自换上的方式不同；
- 装上以后来源记 `local`。

解包、五关校验、整包核、确认卡、排队换上、提示都走 0254 那一套，不另写。「界面插件」页签上「从本地导入…」的按钮和选文件窗口是 K11。

## 用户场景

1. 装着演示服务 v2、演示卡 v1：把演示卡 v2 的包放在「下载/我的 插件/」里导入，确认卡写「升级」、现在用的是 v1；确认以后演示卡换成 v2，上一个是 v1，来源是「本地」，存着的内容还在（验收 18）。
2. 导入个人插件「悄悄说」（`tester.greeter-new`）：确认卡写「新装」，种类是个人；信任说明两句：「它会在这台电脑上以你的权限运行代码」「这不是官方插件，只装你信得过的」；确认以后插件列表里它标「个人 · 本地」（验收 22）。
3. 导入 `tester.badge`、`tester.greeter-plain`：确认卡列出装不上的原因（哪个口子只收系统和官方插件；plain 已经由演示服务占着、没写 `takes`），确认按钮灰掉，什么都没变。导入 `tester.greeter-takes`：确认卡单列一行高风险「会顶替内置的 演示服务」，确认以后装上（验收 23～25 的「拒导入、确认卡」那半）。
4. 拿各种包跟已装的比：
   - 比现在用的旧：卡上问「是否强制覆盖」，确认以后换上旧版本，原来的成了上一个、记成跳过的版本；
   - 跟现在用的完全一样：卡上写「已经装了」，没法确认；
   - 跟上一个完全一样：确认以后跟「回到上一个版本」一样；
   - 三段号一样、通道不同：写「换通道」，确认以后换上；
   - 版本号跟现在用的或上一个一样、内容不同：写「同号不同内容，导入会替换它」，确认以后被替换的那份进废纸篓、换上新内容。
5. 选的不是插件包、包被改过、签名不对、`openatelier.` 开头没签名、是系统插件、要更新软件才能用、是给别的平台打的：不出卡，出一条提示写清原因，什么都没变；选的文件原样留着。

## 验收标准

- [x] B1：**导入升级**（验收 18，〔服务〕）。假 GitHub 上有演示服务、演示卡 v1 和 v2：空数据目录装两个 v1，把演示服务更新到 v2；用演示卡 v2 的包（打包帮手打出来、测试钥匙签好的那个文件）调 `importLocal({ source: { kind: 'path', path } })` 马上回 `operationId`；确认卡一项：`change: import`、`imported.comparison: upgrade`、`imported.path` 是那个路径、`current` 是 v1、`problems` 空。确认以后 `installed.json` 里演示卡 `origin: local`、现在用的 v2、上一个 v1；`list` 里 `origin: local`；演示卡存的状态文件还在；选的包文件还在原处。
- [x] B2：**导入个人插件**（验收 22，〔服务〕）。装着演示服务的 host 导入 `tester.greeter-new` 的包（不签名）：卡上 `plugin.kind: personal`、`imported.comparison: new`、`trust` 是 `host-code`、`not-official` 两项，能力里有「往『回声的说法…』里插了东西」。确认以后 `list` 里它 `kind: personal`、`origin: local`。
- [x] B3：**拒导入、确认卡**（验收 23～25 的那半，〔服务〕）。装着演示服务、演示卡的 host 导入 `tester.badge`：卡上 `problems` 是 `extension-rejected`，参数写明口子；导入 `tester.greeter-plain`：`problems` 写明 `plain` 由演示服务占着、没写 `takes`；两种 `confirm` 都回 `INVALID_INPUT`，插件仓没有它们的目录、`installed.json` 没变。导入 `tester.greeter-takes`：卡上有一行 `risk: high` 的「会顶替内置的 演示服务」，确认以后装上，`echo` 不带说法时 `by` 是它。
- [x] B4：**七种比较结果**。纯函数 `importComparisonOf` 的单测：七种各一条，加两条判定顺序：「就是上一个」排在「换通道」前（上一个正好是另一个通道的同号版本时）；版本号只差构建信息的按升级算。`PluginOperations` 的单测（假的插件服务、测试废纸篓）各走一遍换上：
  - `downgrade`：换上以后 `skipped` 是原来的版本、原来的成了上一个；
  - `installed`：卡上 `problems` 是 `already-installed`，`confirm` 回 `INVALID_INPUT`；
  - `previous`：确认以后走「回到上一个版本」那条边（两版对调、换下的记跳过），解开的目录删掉；
  - `channel`：换上，不记跳过（beta → alpha 版本号变小，也不记）；
  - `replace`（跟现在用的同号）：先撤掉插件，旧的版本目录进了测试废纸篓，再放新的，`installed.json` 记新指纹，插件换上新一代；
  - `replace`（跟上一个同号）：旧的上一个进了测试废纸篓，新内容成了现在用的；
  - 旧目录移不进废纸篓（进了 `trash-pending/`）时出「有文件夹没能移进废纸篓」提示。
- [x] B5：**不出卡就拒的**（失败路径表「sha256、签名不对；多余文件、符号链接、越界路径；冒充系统插件、冒用官方 id」的导入那半）。`importLocal` 当场回错、不开操作的：路径不是绝对路径、不是普通文件（`INVALID_INPUT`），不在（`NOT_FOUND`），比解包的上限 `MAX_UNPACKED_BYTES`（1 GiB）大（`INVALID_INPUT`）。开了操作、核不过的：不是 zip、文件被改过（`bad-package`）、签名对不上、`openatelier.` 开头没签名（`impostor`）、系统插件（`system-not-trusted`）、接口级别不够（`api-too-new`）、`platform` 不是这台主机（`no-package-for-platform`）：不出卡，操作结束，出一条 `import-rejected` 提示（带原因码，不带 `pluginId`），`staging/` 空、插件仓没变、选的文件还在。七种原因码单测各一条，〔服务〕走一条（冒用官方 id）。
- [x] B6：**路径带中文和空格**（验收 33 的导入那半，〔服务〕）。host 的数据目录放在带中文和空格的目录下（「数据 目录/」），B1 的包放在测试临时目录下的「下载/我的 插件/演示卡 v2.oaplugin」导入，照样过。
- [x] B7：**队列和再核**。核出插件 id 以后，操作才占上这个插件（`OperationQueue.claim`）：这个插件已经有别的操作在进行，操作结束、出 `operation-failed` 提示「正在进行别的操作」；两个导入读出同一个 id 时，后一个这样结束，前一个不受影响（单测）；占上以后再对它点装、更新、导入回 `CONFLICT`。`cancel` 在等确认时取消：卡撤掉、解开的目录删掉、选的文件还在。卡挂着时插件仓变了（别的导入把同号的内容换了，比较结果跟出卡时不一样了），`confirm` 回 `CONFLICT`「情况变了，重新点一次」、卡撤掉。单测。
- [x] B8：`plugins-remote.ts` 的 `notYet` 只剩 `openLog`（K11）。附 grep 命令和输出。
- [x] B9：现有测试照过；送审前 `pnpm check:quick` 全过。

## 设计

### 跟方案、设计、0254 的出入（主对话 0cb83fb4 2026-12-11 定）

1. **确认卡的项加 `imported`**：设计第 14.5 节只写 `change: import`「带本地导入的比较结果」，0254 的 `confirmCardItemSchema` 没有放它的地方。加一个可选字段 `imported: { comparison, path }`，只有 `change: import` 的项有；`comparison` 是 `new`、`upgrade`、`downgrade`、`installed`、`previous`、`channel`、`replace` 之一（protocol 导出 `IMPORT_COMPARISONS`，线上照 `reason`、`change` 收字符串）；`path` 是导入的那个包，卡上写「本地 · <包的位置>」（业务机制第 12.2 节）。页面按 `comparison` 选卡上的话和按钮（「导入」「强制覆盖」「换到 beta」……）。
2. **还没读出包是谁的时候，操作不占插件**：`importLocal` 马上回 `operationId`，那时还不知道插件 id。`OperationQueue` 加 `claim(operationId, ids)`：解包、核过、读出 id 以后才占上，这个插件已经有别的操作在进行时，这次导入结束、出 `operation-failed` 提示。占上之前插件列表里看不到这个操作，页面按 `operationId` 等卡或提示。
3. **核不过的不出卡，出一条提示 `import-rejected`**：设计第 10.9 节只写了「校验 → 跟已装的比 → 确认卡」。解包、五关校验没过时还没有一个能写上卡的插件（读不出清单就不知道是谁），所以不出卡，操作结束，提示码 `import-rejected`、参数带原因码和原因的参数，不带 `pluginId`（0254 出入第 1 条已经让它可选）。整包核（口子、`takes`、依赖方向、服务）没过的照 0254 出卡、写进 `problems`。
4. **缺系统插件不一起装**：设计第 14.7 节「要先装、先更新系统插件（确认卡上能一起装）」说的是在线装。导入的包要的系统插件本机没有或不够时，写进卡的 `problems`（`service-missing`、`service-too-old`），出路是先去插件市场装、更新它（业务机制第 11 节的出路）。一张卡上混本地的包和要下载的系统插件要另走一条，K10 不做，写进「以后」。
5. **「版本过低」强制覆盖要记跳过的版本：改状态机第 1 条**。`placed` 事件加可选的 `isDowngrade`：为真时原来的版本记成 `skipped`（业务机制第 5.2 节「记成『退回掉的』」）。不从版本号大小推：换通道（0.4.0-beta → 0.4.0-alpha）按版本号也是变小，可它不该记跳过。 「同号不同内容」替换的是上一个、确认后它成了现在用的，也带 `isDowngrade`（一审 S2，见「已定的默认」）。
6. **平台在导入入口核，不改 `verifyPluginPackage`**：设计第 10.9 节的校验里有「平台」。在线装按条目取本机的那个包、指纹对上就对了平台；打包自查（`scripts/plugins/self-check.ts`）核的不一定是本机的包。所以 `verifyPluginPackage` 不动，只在导入这一层核：产物清单写了 `platform` 而且不是本机的，拒（`no-package-for-platform`，跟在线装没有给这台机器的包同一个码）。
7. **「第一次导入时提醒」不另加字段**：卡上 `trust` 照 0254 对个人插件带 `not-official`；`imported.comparison` 是 `new` 时页面把它显示成提醒「这不是官方插件，只装你信得过的」。验收 22 的「两句信任说明」就是 `host-code`、`not-official`。
8. **「换通道」不记通道**：业务机制第 5.2 节写「以后『新版本』按 beta 通道算」。总清单每个插件只有 `beta` 一个通道（设计第 10.3 节），通道写在版本号里，`hasUpdate` 照版本号比，没有要另记的，不给 `installed.json` 加字段。
9. **「同号不同内容」先把旧目录挪开、再放新的**（一审 M1 改了顺序，复审 M2 改了挪去哪）。替换的是现在用的那一版时，照卸载（0254 一审 M4）先让插件服务撤掉它 → 被替换的那个版本目录改名挪进 `trash-pending/`（同一个数据目录、同一个卷，改名一定成）→ 把新的放进去 → 记 `installed.json` → 换上 → 最后把挪开的那份从 `trash-pending/` 移进废纸篓，移不进就留在那里、出「有文件夹没能移进废纸篓」，下次启动再试（跟卸载一个口径）。挪开、放、记哪一步出错，都先把挪开的那份挪回原位（原位上放了一半的新内容先删掉），再照原来的记录换回来，跑的还是旧内容。卡挂着时，0254 的世界指纹之外再重算一次比较结果（世界指纹不看指纹，同号换了内容它看不出来），跟出卡时不一样就回 `CONFLICT`「情况变了」。
   - **已知限制**：崩在「旧目录挪开了、`installed.json` 还没记」之间时，挪开的那份还在 `trash-pending/`，下次启动跟别的没移成的一样移进废纸篓（不删，找得回来）；版本目录要么是空的、要么是没记上的新内容，加载前核不过：插件列表写「文件被改过」、出一条提示，出路是「从本地导入…」（需求 0260），重新导入一次就好，不另做恢复。

### 七种比较结果（`market/import-comparison.ts`）

`importComparisonOf(installed, imported)`：拿 `installed.json` 里这个插件的现在用的、上一个（版本号、指纹）跟包的版本号、指纹比，按下面的顺序取第一个成立的。版本号相同按字符串比（插件仓的目录按它分），新旧按 sdk 的 `compareVersions` 比。

| 顺序 | 结果        | 条件                                   | 确认以后                                                            |
| ---- | ----------- | -------------------------------------- | ------------------------------------------------------------------- |
| 1    | `new`       | 没装（卸载过的也算没装）               | 放进插件仓、记「已登记」、换上（第 1 条，`origin: local`）          |
| 2    | `installed` | 跟现在用的版本号、指纹都一样           | 卡上 `problems` 是 `already-installed`，确认不了                    |
| 3    | `previous`  | 跟上一个版本号、指纹都一样             | 走「回到上一个版本」（第 10 条）；解开的目录删掉                    |
| 4    | `replace`   | 跟现在用的或上一个版本号一样、指纹不同 | 旧的那个版本目录进废纸篓，放新的，记「已登记」、换上（出入第 9 条） |
| 5    | `channel`   | 跟现在用的三段号一样、通道不同         | 放进插件仓、换上                                                    |
| 6    | `upgrade`   | 比现在用的新（只差构建信息的也算）     | 放进插件仓、换上，原来的成了上一个                                  |
| 7    | `downgrade` | 比现在用的旧                           | 同上，原来的记成跳过的版本（出入第 5 条）                           |

### host 这一侧（`packages/host-core/src/plugins/market/`）

- `local-package.ts`：`readLocalPackage(path, …)`，导入的入口那一层：解包（`unpackPluginPackage`，不带 `expectedSha256`）→ `verifyPluginPackage`（不带 `listed`）→ 平台（出入第 6 条）。回解开的目录、产物清单、按签名算出的种类，或者诊断；没过的删掉解开的目录。选的文件只读，不挪、不删。
- `import-comparison.ts`：`importComparisonOf`，纯函数（上表）。
- `plugin-operations.ts`：`importLocal(source)`。当场核路径（绝对路径、普通文件、不超过 1 GiB），开操作马上回 `operationId`；后头走：`readLocalPackage` → `queue.claim` → 比较 → 出卡 → 等确认 → 排队换上。卡、再核、换上都走 0254 那一套：
  - 装、更新、导入下好的一版统一成一种（来源 `market` 带条目、来源 `local` 带包的路径），`swapInOne` 照它记 `origin`，变更记录取产物清单的 `changes`，只有在线装的才清下载的包；
  - 卡上的项照比较结果写 `change: import`、`imported`；
  - 再核在 0254 的「世界指纹」之外再算一次比较结果，跟出卡时不一样就回「情况变了」（出入第 9 条那种：同号换了内容，世界指纹不看指纹）；
  - `previous` 复用退回的那段换上；`replace` 用插件仓新加的 `setAside`（挪进 `trash-pending/`）、`putBack`（挪回原位、设回只读），记上以后用 `trashFromPending` 移进废纸篓（启动时重试 `trash-pending/` 也走它，只有这一份）。
  - 拆包和五关校验、没过删目录这一段只有一份（`fetch-verified.ts` 的 `verifyUnpackedPlugin`，在线装和导入共用，一审 S3）。
  - 导入先占上插件、再读 `installed.json` 算比较结果（一审 S1），卡上的 `current`、再核读的都是占上以后的样子。
- `operation-queue.ts`：`claim(operationId, ids)`（出入第 2 条）。
- `plugin-notices.ts`：提示码加 `import-rejected`（出入第 3 条）。
- `confirm-cards.ts`：卡的 `change` 加 `import`，项可带 `imported`。
- `store/installed-record.ts`：第 1 条 `placed` 加 `isDowngrade`（出入第 5 条）。
- `plugins-remote.ts`：`importLocal` 接上，`notYet` 只剩 `openLog`。

### 两侧共用（`packages/protocol/src/plugins.ts`）

- `IMPORT_COMPARISONS`；`confirmCardItemSchema` 加可选的 `imported: { comparison, path }`（出入第 1 条）。

### 留到以后

- 「界面插件」页签上「从本地导入…」、系统的选文件窗口、卡上的话和按钮（K11）。
- 包从页面分段传到主机（`{ kind: 'upload', uploadId }`，设计第 10.9 节，多主机那一版）。
- 导入时把缺的系统插件从总清单一起装（出入第 4 条）。

## 已定的默认

| 默认                                                                                                                                                                            | 理由                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 路径不是绝对路径、不在、不是普通文件、比 1 GiB 大，`importLocal` 当场回错、不开操作                                                                                             | 这几种马上能知道，用不着等卡或提示；1 GiB 跟解包的上限 `MAX_UNPACKED_BYTES` 一样，比它大的包解开也过不了                                                                                     |
| 导入不动你选的那个包：只读，不挪、不删                                                                                                                                          | 那是你的文件；暂存只在插件仓的 `staging/` 里                                                                                                                                                 |
| 「升级」卡上的变更记录取包里产物清单的 `changes`                                                                                                                                | 包只带它自己这一版的记录，中间版本的记录本地没有；在线装取的条目 `changes` 也是这一版的                                                                                                      |
| 系统插件的包不另加原因码，照 K2 回 `system-not-trusted`；页面在 `import-rejected` 里看到它写「系统插件只能随软件或者从市场装、更新」                                            | 没有总清单条目时系统插件一律过不了身份那一关，码已经说清了                                                                                                                                   |
| 「同号不同内容」替换的是上一个、确认后它成了现在用的（效果等于退回）：被换下的那一版记进跳过的版本；替换的是现在用的那一版（现在用的没变）不记（一审 S2，主对话 2026-12-11 定） | 跳过的版本防的是「你有意用旧的，市场马上又劝你更新回去」；「版本过低」强制覆盖、「回到上一个版本」（状态表第 10 条）都记，三种有意退回一个口径。按比较结果和替换的是哪一格定，不比版本号大小 |
| 官方插件的包导入以后来源是 `local`；总清单里有更新的版本时照常能在线更新，换上以后来源回到 `market`                                                                             | 来源记的是现在用的这一版从哪来（设计第 14.4 节）                                                                                                                                             |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1       | `apps/host/src/local-import.test.ts`「B1、B6（验收 18、33）」：假 GitHub 发演示服务 v2、演示卡 v1，`check` 后装演示卡 v1；从「下载/我的 插件/演示卡 v2.oaplugin」导入签好的 v2：卡一项 `import`、`imported: { comparison: upgrade, path }`、`current` v1、`plugin.kind` official、`problems` 空；确认后列表 `origin: local`、`version` v2、`previousVersion` v1，`installed.json` 现在用的 v2，演示卡存的状态文件还在，包还在原处                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| B2       | `apps/host/src/local-import.test.ts`「B2（验收 22）」：插件仓先放演示服务 v2、演示卡 v1；导入 `tester.greeter-new`：`imported.comparison: new`、`plugin.kind: personal`、`trust` 是 `host-code`、`not-official`，能力里有「往『回声的说法：把字换个说法再还回去』里插了东西」；确认后列表 `kind: personal`、`origin: local`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B3       | `apps/host/src/local-import.test.ts`「B3（验收 23、24）」：`tester.badge` 卡上 `extension-rejected`、`point` 是演示卡的徽章口子；`tester.greeter-plain` 卡上 `extension-rejected`、`point` 回声的说法、`entry: plain`、`by` 演示服务；两张卡 `confirm` 都回 `INVALID_INPUT`，`installed.json` 里还是那两个。「B3（验收 25）」：`tester.greeter-takes` 卡上有 `risk: high`「会顶替内置的 演示服务」，确认后 `echo { greeter: plain }` 回「顶替：你好」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| B4       | `packages/host-core/src/plugins/market/import-comparison.test.ts` 8 条（七种各一条加判定顺序）；`packages/host-core/src/plugins/market/local-import.test.ts`「本地导入的七种比较结果各自怎么换上」9 条：新装（来源 local、包原样留着、staging 空）、升级、版本过低（`skipped` 是原来的版本）、换通道 beta → alpha（不记 `skipped`）、已经装了（`already-installed`，确认回 `INVALID_INPUT`，取消后 staging 空）、就是上一个（两版对调、记跳过）、同号不同内容替换现在用的（先「撤掉」再「换上」、旧目录在测试废纸篓、记新指纹、插件仓里是新清单）、替换现在用的不记跳过、替换上一个记跳过（一审 S2）、替换上一个时不撤掉在跑的、旧目录移不进废纸篓（进 `trash-pending/`、出 `pending-trash`）。「同号不同内容出错时换回来」4 条（一审 M1）：挪开、放（放好以后才抛）、记三种出错，都核插件先撤掉再换回旧的、`installed.json` 是旧指纹、插件仓里是旧清单、staging、`trash-pending/` 和测试废纸篓都空；记上以后挪开的那份移不进废纸篓：新内容照常换上、留在 `trash-pending/`、出 `pending-trash`、不出 `operation-failed`；崩在挪开以后（复审 M2）：对新建的插件仓跑启动整理，挪开的那份进了测试废纸篓、内容都在。状态机：`installed-record.test.ts`「第 1 条：本地导入强制覆盖成旧版本（isDowngrade）……」 |
| B5       | `packages/host-core/src/plugins/market/local-import.test.ts`「拆不开、核不过的不出卡」7 条（不是 zip、文件被改过 `bad-package`，签名不是我们的 `bad-signature`，`impostor`，`system-not-trusted`，`api-too-new`，`no-package-for-platform`）：各出 `import-rejected`、`cause` 是那个码、不带 `pluginId`，没卡、staging 空、插件仓空、包还在；「当场就挡的」：相对路径、目录 `INVALID_INPUT`，不在 `NOT_FOUND`，比 `MAX_UNPACKED_BYTES` 大一字节的稀疏文件 `INVALID_INPUT`，没出提示。〔服务〕：`apps/host/src/local-import.test.ts`「B5」不签名的演示卡包：列表出 `import-rejected`（`impostor`）、没卡、演示卡还是 v1、包还在                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| B6       | 同 B1：数据目录是「数据 目录」（`scratchPluginHome`），包在「下载/我的 插件/演示卡 v2.oaplugin」；host-core 的单测也都在「本地 导入-*/数据 目录」「下载/我的 插件/」下跑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| B7       | `packages/host-core/src/plugins/market/operation-queue.test.ts`「开的时候不知道管谁的操作（本地导入）……」；`local-import.test.ts`「两个导入读出同一个插件：后一个结束、出 operation-failed（正在进行别的操作），前一个照常出卡、能装」「卡挂着时……比较结果变了：确认回 CONFLICT『情况变了』、卡撤掉」；等确认时取消见 B4「已经装了」；「导入跟市场装撞上同一个插件」两条（一审 S5）：导入先占上，`install` 回 `CONFLICT`；市场装先在下载中，导入结束、出 `operation-failed`，市场装照旧在下载                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| B8       | `git grep -n "notYet(" -- packages/host-core/src/plugins/plugins-remote.ts` 只有定义和 `openLog: () => notYet('打开插件日志')` 两行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B9       | 本机 `pnpm check:quick --base next/plugin-skeleton` 在 93092417（树 761c0c5e）、0b1a7594（树 5a38d594）、5f97051a（树 ec53c453）上 15 项全过（全量）。Mac mini 在 93092417、0b1a7594 上 `check:quick` 带基准 15 项全过，在 5f97051a 上 `local-import.test` 5 条、host-core `market/` 96 条、`diagnostic-codes.test` 2 条全过；家目录和临时目录不同卷，没出 EXDEV，跑完废纸篓没留东西。审核员 34fbded5 三轮，三审 5f97051a 可合                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

测试帮手：host-core 的 `market/market-testing.ts` 加了 `newSigningKey`、`writeTestPluginPackage`（手搭小插件包，几毫秒），`fetch-verified.test.ts` 改用它，拼包的代码只有一份；apps/host 的 `settled`、`cardFor` 从 `plugin-operations.test.ts` 挪进 `testing/plugin-watch.ts`，两份〔服务〕测试共用。sdk 的诊断码表 `PLUGIN_DIAGNOSTIC_CODES` 是唯一的一张（主对话 2026-12-11 定）：加了 `already-installed`，补齐 K9 用了却没写进去的装时核对码（`service-missing`、`service-not-allowed`、`service-too-old`、`extension-point-missing`、`extension-point-too-old`、`dependency-upward`、`version-conflict`）和插件提示的码（`fallback`……`import-rejected`），每个写了参数；`no-package-for-platform` 补了导入时带的 `built`。host-core 的 `NOTICE_CODES` 用 `satisfies` 绑着这张表；`packages/host-core/src/plugins/diagnostic-codes.test.ts` 扫 host-core、client-core、sdk 的源码，写死的码都得在表里（把 `version-conflict` 从表里拿掉，这条会挂，核过）。
