# 0260 插件机制骨架：验收补缺（文件被改过的提示、卸载后的占位）

> **状态：** 已完成
> **分支：** `feat/skeleton-acceptance-gaps`（从集成分支 `next/plugin-skeleton` 拉，变基到 c70a199e，合回它）

## 背景

骨架整体验收（需求 0259）对《插件机制代码架构设计》第 20.2 节 36 条时查出两处产品缺口：

- **G1（第 21 条：插件目录里的文件被改过，加载前发现、不加载、提示）**：只做到了不加载。host 启动时核不过的，`packages/host-core/src/host.ts` 的 `pluginCandidatesOf` 只写一条警告日志；插件列表里它是 `damaged`（`plugin-list.ts` 的 `stateOf` 按「装着、没登记」算出来的），可 `problem` 是空的、没有提示，页签上看不出为什么，也没有「重新装一次」的出路（0257 已定的默认把它留给了「要 host 能同版本重装」）。画布上它的卡画的是「没有插件提供 <组件 id>」，不是设计第 14.6 节的「文件被改过」。0256 的已知限制写着「加载前的核对报『文件被改过，重新装一次』」，这句提示其实不存在。系统插件核不过时，设计第 10.2 节要「按上一个 → 自带的那份顺序换」，现在也是只跳过。
- **G2（第 35 条：卸载后画布上的卡变成「需要插件（已卸载）」的占位，内容留着）**：卸载以后插件从注册表里没了，页签的占位只有七种（`packages/client-core/src/runtime/tab-content.ts`），画的是「没有插件提供 <组件 id>」。设计第 7.2 节的表：插件仓里没有 →「需要插件 <名字>」，总清单里有它就带「安装」；0257 卸载那一块写的是「画布上它的卡变成『需要插件（已卸载）』」。照设计补，不改 0257 的文案。

## 用户场景

1. 演示卡装好了，有人改了 `store/openatelier.demo-card/<版本>/page.js`。重启软件：演示卡没加载；「界面插件」页签顶上红条「演示卡 0.1.0-beta：版本目录里的文件被改过（file-hash page.js），没加载」，带「重新装一次」「看详情」；演示卡那张卡的主操作是「重新装一次」，详情的状态写原因（哪个文件、怎么不对）；画布上演示卡的卡画「演示卡 的文件被改过，没加载」，内容留着。点「重新装一次」→ 下载同一版、核过、出确认卡 → 亲手点确认 → 坏的那份进废纸篓、换上好的，画布上的卡自己画回来，红条没了。
2. 演示服务 v2 装着、上一个是 v1，v2 的文件被改了。重启：自动换回 v1（演示卡照常能用），顶上红条「演示服务 v2 起不来，已经换回 v1：文件被改过」；v2 不记成跳过的版本，演示服务那张卡照常有「更新」，点了就是把 v2 重新装一次。没有上一个时跟场景 1 一样：不加载、提示、「重新装一次」。
3. 画布上有两张演示卡，卸载演示卡：两张卡都画「需要插件 演示卡（已卸载）」，带「安装」，内容留着。点「安装」打开设置「界面插件」页签里演示卡的装那一步，确认卡出来后亲手点「安装」；装好以后两张卡按存着的内容画回来。
4. 画布上有一张卡，它的插件在这台主机上从没装过、总清单里有：画「需要插件 <名字>」带「安装」。总清单里也没有、也没装过（列表里认不出是谁）的照旧画「没有插件提供 <组件 id>」。

## 验收标准

- [x] A1（G1，〔服务〕）：装好的演示卡改坏 `page.js` 后重启 host：注册表里没有它；插件列表里它 `state: damaged`、`problem` 是 `files-tampered`（`reason: file-hash`、`file: page.js`）；`notices` 里有一条 `damaged`（带版本和原因）；`installed.json` 没变。
- [x] A2（G1，〔服务〕）：「重新装一次」：`reinstall({ id })` 下载总清单里同一版、五关核过、出卡（`change: reinstall`），确认后坏的那份进（测试的）废纸篓、换上，注册表里有它、`state: running`、`damaged` 提示没了；没确认就取消的，坏的那份原样留着。总清单里这个插件已经是更新的版本时拒（`INVALID_INPUT`，出路是「更新」）；没坏的拒（`CONFLICT`）。
- [x] A3（G1，〔服务〕）：本地导入的插件（个人插件）文件被改过：提示的出路是「从本地导入…」；导入同一个包（比较结果「已经装了」）在现在用的这一版坏了时不报 `already-installed`，能确认，确认后同场景 1 换上。
- [x] A4（G1，〔服务〕）：系统插件现在用的这一版核不过、有上一个且上一个核得过：启动时换回上一个，`installed.json` 记 `fallback`（`problem.code: files-tampered`），不记 `skipped`，坏的那份进废纸篓；插件列表 `hasUpdate` 照常、能「更新」装回。没有上一个：同 A1，出路「重新装一次」。
- [x] A5（G1，〔服务〕）：换上、启用、重新加载、退回时核不过的，也记进同一张表：列表 `damaged` 带原因、出 `damaged` 提示（不只是一条 `operation-failed`）。加载前核出接口级别不够（`api-too-new`、`api-too-old`）的算 `incompatible` 带原因，不算 `damaged`、不出 `damaged` 提示。
- [x] A6（G1，〔界面〕）：页签顶上红条、卡上主操作「重新装一次」（本地来的「从本地导入…」，总清单里有新版本的「更新」）、详情状态写原因；画布上它的卡画「<名字> 的文件被改过，没加载」。不兼容、等待的插件的卡也画各自的占位（三种各一条页面单测）。
- [x] A6b（G1，〔服务〕）：后台插件调 `reinstall` 被拒；不在亲手点里调被拒。
- [x] A7（G1，进程级）：apps/host 的用例：真 host 进程装好演示卡 → 停 host → 改插件目录里一个文件 → 重起 host：列表、提示、注册表照 A1；点「重新装一次」走完后恢复。
- [x] A8（G2，页面单测）：组件 id 前缀认出的插件在列表里、没装：带 `uninstalled` 的画「需要插件 <名字>（已卸载）」，没有的画「需要插件 <名字>」；总清单里能装的带「安装」，装不了的（个人插件、要先更新软件）带「看详情」；列表里认不出的照旧「没有插件提供」。
- [x] A9（G2，端到端）：画布上有演示卡、内容改过，卸载演示卡：卡变成「需要插件 演示卡（已卸载）」、内容留着；点卡上的「安装」打开设置里装的那一步，确认后卡按存着的内容画回来。

## 设计

### 跟设计、0254、0256、0257 的出入（主对话 0cb83fb4 2026-12-11 定，前八条照推荐，第 9～12 条是主对话后加的）

1. **核不过不写进 `installed.json`，状态机不加边。** 每次加载前都会再核（设计第 10.2 节），结果只取决于盘上的文件；记进 `installed.json` 就成了第二份真相（文件好了记录还在，要另写清除的边）。也不借「有问题」那条边（`disabledReason: 'problem'`）：那会把插件当成停用——下次启动 `readStoreCandidates` 跳过停用的、不再核，页签画「已停用」，「重新加载」也修不好。改成插件服务在这次运行里记一张「加载前核不过」的表（id → 版本、原因），启动、换上、启用、重新加载、退回、系统插件换回时核不过都记进去，换上成功、撤掉、卸载时删。盘上的文件是唯一的真相；这张表只归插件服务，插件列表的 `damaged` 和 `problem`、提示、画布占位都经它的接口取，不各算一份。
2. **提示码新加 `damaged`**（进 sdk 的诊断码表 `PLUGIN_DIAGNOSTIC_CODES` 和 `NOTICE_CODES`，0256 的 `diagnostic-codes.test.ts` 守着）：按上面那张表现算（跟 `fallback`、`disabled-by-problem` 一样每次现算，id 由插件和版本定，关掉的这次运行不再出），参数 `version`、`cause`（`files-tampered`、`bad-signature`……）和原因的参数。页面上红色，出路「重新装一次」（总清单里是同一版）/「更新」（总清单里更新）/「从本地导入…」（本地来的）加「看详情」。
3. **「重新装一次」是新方法 `reinstall({ id })`（P15）**：契约跟 `install` 一样写 `requiresGesture`（整份契约 `allow: ['system']`），后台插件调不到、不在亲手点里调不了。只给现在用的这一版核不过、总清单里正好是这一版的插件。走装的那条路（下载、五关、出卡、亲手确认、排队），卡上的 `change` 新加 `reinstall`（只追加）；换上时先把坏的那份 `setAside` 挪开、放好新的、记上，再把挪开的移进废纸篓，没换成就 `putBack`（0256 同号替换那一套）。`installed.json` 只换 `current` 的指纹（理应一样）和来源，不动 `previous`、`skipped`。不并进 `install`：`install` 对装着的回 `CONFLICT` 是 0254 定的，混进去以后「装」和「修」分不清。
4. **本地来的（个人插件、本地导入的官方插件）出路是「从本地导入…」**：导入的比较结果是「已经装了」、而现在用的这一版核不过时，不报 `already-installed`，按场景 1 换上。不另加比较结果。
5. **系统插件核不过照设计第 10.2 节换回上一个，但不记跳过的版本、坏的那份进废纸篓。** 跟第 10.6 节第 6 条（起不来）不同：那一版本身没毛病，坏的是盘上这一份；记成跳过，总清单再推它就不提示了，等于把「更新」这条修复的路堵上。坏的那份可能是有人动过、想留着看的，进废纸篓不直接删。没有上一个（第二版没有自带的那份）的跟官方插件一样：不加载、提示、「重新装一次」。复用 `fallback` 的记录和提示，原因写 `files-tampered`。
6. **画布占位**：设计第 14.6 节 `damaged` 的「文件被改过」一起补（不然 G1 在画布上看不出来）：「<名字> 的文件被改过，没加载」，出路「看详情」打开设置里它的详情。`incompatible`、`waiting` 的占位（第 14.6 节也有）同样缺，顺带补（主对话定）：「<名字> 跟软件或它要的插件对不上，没加载」「<名字> 要的服务还没装，没加载」，出路都是「看详情」，原因写在详情里（见「已定的默认」）。
7. **G2 分三种**：组件 id 写成「<插件 id>/<名字>」（设计第 7.2 节），按前缀在插件列表（K11 `PluginMarketService` 喂给插件表的那份）里找：
   - 列表里有、没装、带 `uninstalled` →「需要插件 <名字>（已卸载）」；
   - 列表里有、没装、没卸载过（总清单里有、这台从没装过）→「需要插件 <名字>」；
   - 列表里没有（总清单、卸载记录里都没有；移除了的系统插件；列表还没到）→ 照旧「没有插件提供 <组件 id>」。
     按钮：`latest.isInstallable` 的「安装」，别的（个人插件 `latest` 是 null、要先更新软件、要先装系统插件）「看详情」。
8. **「安装」去哪**（画布上不出确认卡）：在点击里调 `pluginMarket.install([id])`，拿到操作 id 后打开设置「界面插件」页签，路径是这个插件的详情 → 装的那一步（K11 的步骤卡，`flow: market`），确认卡在那里亲手点。不在画布上出确认卡（设计第 10.4 节：确认只在设置里点）。「看详情」打开到详情。

9. **从本地导入的路径框：默认值在开卡时就位，卡建出来以后不再往框里写**（主对话后加，0257 的偶发）。Mac mini 上 `plugins-tab.spec.ts`「从本地导入个人插件…」偶发：路径框里是「host 的数据目录 + 测试填的长路径」。原因：0257 的导入卡建出来以后才异步问主机的「下载」目录（`startAtDownloads`），回来时只看模型里的路径还是空的就写进去；可这时框可能已经聚焦、全选、正要输入（Playwright 的 `fill`、真用户开卡后马上打字都会），React 把框换成默认值、光标到末尾，接着输入的字就拼在后面。在模型里加「动过没有」的标记堵不严：普通命令是排队的，前面有命令在等主机时这个标记也会晚到。改成：打开导入卡的四个地方（列表的「从本地导入…」、卡上的、提示的、详情提示的）都走 `openImportStep`，先问「下载」目录（没有用家目录，问不到就空着），作为步骤卡的参数 `startPath` 带进去，卡建出来时同步就在框里；卡里删掉 `startAtDownloads`，再也不异步写路径框。端到端也先等框里有起始路径再填。

10. **开发版里被仓库插件顶替的，照设计接上 `shadowed`**（主对话后加，审计员甲查出）。设计第 14.4 节 `shadowedBy: 'repo'`、第 14.6 节 `shadowed`（「用仓库里那份画」）原来没接：被同 id 的仓库插件顶替的插件仓那份，启动时照样去核，核不过就记进「加载前没核过」的表、出 `damaged` 提示和「重新装一次」，系统插件的那份还会被换回、改写 `installed.json`。改成：启动时被顶替的那份不读、不核、不换回（`readStoreCandidates` 收 `shadowed`）；插件服务 `isShadowedByRepo(id)`（跑的是仓库插件），`useStoreVersion` 遇到它不碰插件仓、不记没核过（记录照改，跑的还是仓库里那份）；插件列表里装着又被顶替的写 `state: shadowed`、`shadowedBy: 'repo'`，排在停用、文件被改过之前；画布上 `shadowed` 不画占位，照常画仓库里那份。没装、只有仓库里有的插件（`origin: repo`）进不进插件列表不在这份里。

11. **起不来被自动停用的，画布写「有问题，已停用」**（主对话后加，审计员乙查出的 G-2）。设计第 7.2、14.6 节把「停用了」和「有问题已停用」分开，原来插件表的列表条目没带停用原因，自动停用的也画「已停用，启用后恢复」。`ListedPlugin` 加 `isStoppedByProblem`（列表的 `disabledReason` 是 `problem`），占位多一种 `plugin-stopped-by-problem`：「<名字> 有问题，已停用」带「看详情」（详情里有重新加载、回到上一个版本）。
12. **一个插件都没有时，空画布正中写「还没有装插件」带「去装插件」**（主对话后加，审计员乙查出的 G-1，设计第 7.4 节、验收 1）。原来只在空宫格里有。插件表加 `hasAnyPlugin()`：注册表里登记着的（含开发版的仓库插件、测试构建编进页面的夹具），或插件列表里装着的（停用了也算），都没有才算「一个插件都没有」；空画布这时写「还没有装插件」，有插件照旧提示右键新增。「去装插件」收成一个组件（`card/go-install-plugins.tsx`），宫格和画布共用。测试构建默认把夹具插件编进页面，端到端看不到「一个插件都没有」：测试钩子认 `?fixtures=none`（`apps/web/src/testing.ts` 的 `builtInPluginsFor`，正式构建整个去掉），testkit 的 `connectHost` 加 `hasFixtures: false`。

### 页面这一侧

- `packages/client-core/src/plugins/plugin-table.ts`：`ListedPlugin` 加 `isInstalled`、`isUninstalled`、`canInstall`，`page-plugins.ts` 的 `listedPluginsOf` 从市场列表取（有没有 `version`、`uninstalled`，`latest.isInstallable`）。
- `packages/client-core/src/runtime/tab-content.ts`：新加 `plugin-damaged`、`plugin-incompatible`、`plugin-waiting`、`plugin-not-installed`（带 `isUninstalled`、`canInstall`）四种占位；`waitingContentOf` 先看列表（`listedContentOf`）：没装的、注册表里也没人声明这个组件 → `plugin-not-installed`；`disabled`、`updating`、`damaged`、`incompatible`、`waiting` → 对应的那种；别的照 0255。
- `WorkbenchRuntime.pluginMarket()`：露出本机 host 的插件市场（`ctx.pluginMarket`），画布占位从这里装。
- `packages/workbench/src/settings/system-tabs/plugins-tab.ts`：从别处带人到「界面插件」的两个入口——`openPluginDetail(settings, id)` 开到详情；`installPluginFromElsewhere({ market, settings }, id)` 在点的那一下发 `install`，再开到详情 → 装的那一步。`models/plugins.ts` 的 `pluginDetailStep`、`stepCardStep` 跟着导出。
- `packages/workbench/src/card/tab-content.tsx`：画四种新占位和按钮（`NotInstalledNotice`、`DetailsButton`），只调上面两个入口。
- 「界面插件」页签：`plugin-cards.ts` 的 `repairOf`（文件被改过怎么修：本地来的 `import`，总清单里正好是这一版的 `reinstall`），卡的主操作、详情头（「重新装 x」）、提示的出路（有新版本先给「更新」）都按它；`NoticeAction` 加 `update`、`reinstall`、`import`；`StepRetry.action` 加 `reinstall`（`flow: market`）；确认卡 `change: reinstall` 主按钮写「重新装一次」，能力跟更新一样只列新增的；详情命令加 `reinstall`（`command-risks.test.ts` 跟着加）。
- 导入卡（出入第 9 条）：`models/plugins.ts` 的 `openImportStep`、`importStartPathOf`，步骤卡参数加可选的 `startPath`，删掉 `startAtDownloads`。
- 0256「已知限制」里「加载前的核对报『文件被改过，重新装一次』」那句原处改成真有的样子；`docs/plugins.md`「host」一节写加载前核不过以后怎样。

### host 这一侧

- `packages/host-core/src/plugins/plugin-candidates.ts`：`SkippedPlugin` 换成带版本和时间的 `LoadProblem`；`isDamage`（接口级别对不上的不算文件坏了）；`readStoreCandidates` 收插件仓（含数据位置）和时间，系统插件文件坏了经状态机的新事件 `damaged` 换回上一个，再核换回的那一版。
- `store/installed-record.ts`：事件 `damaged`，只对有上一个的系统插件起作用（换回、记 `fallback`、不记 `skipped`、副作用 `trash-version`），别的原样不改。
- `plugin-service.ts`：「加载前没核过」那张表，`loadProblems()`、`onLoadProblemsChange()`；启动时交来的照记，`useStoreVersion`、`switchVersion` 核不过记、换上成功和撤掉时去掉。`isRegistered` 没人用了，删掉。
- `host.ts` 的 `pluginCandidatesOf`：启动时核不过的交给插件服务，日志照写一条。
- `market/plugin-list.ts`：`stateOf` 按那张表（只认还是现在用的那一版的），文件坏了 `damaged`、接口级别的 `incompatible`；`problem` 没有 `installed.json` 的问题时写它；`runtime.onChange` 注册表和那张表变了都通知。
- `market/plugin-notices.ts`：`damagedNoticesOf` 现算。
- `market/plugin-operations.ts`：`reinstall`；导入「已经装了」在坏了时放行；`swapInOne` 按「这一版的版本目录已经在插件仓里」走让开再放（同号不同内容、重新装一次都是它）。

### 两侧共用

- `packages/protocol/src/plugins.ts`：方法 `reinstall`（`risk: privileged`、要亲手点）；卡项 `change` 的注释加 `reinstall`（线上本来收字符串）。
- `packages/sdk/src/plugin-api.ts`：诊断码表加 `damaged`，`fallback` 的说明写上「或加载前核出文件被改过」。

### 一审（审核员 d64fbc68）改了的

- **M1**：系统插件因文件被改过换回上一个，提示原因缺了 `reason`、`file`，页面写出一对空括号。根上改：`installed.json` 里 `fallback.problem` 改用带参数的 `pluginProblemSchema`（加载前核不过的那条记全原因，起不来的那几种照旧只有码），`derivedNoticesOf` 把原因的参数一起放进 `fallback` 提示。设计第 10.6 节 `fallback` 的类型、第 14.4 节要跟着改一句（工作室那份，主对话同步）。
- **S1**：`damaged` 提示原来写「<名字> <版本> 的文件被改过，没加载：<原因>」，原因那句又是「版本目录里的文件被改过（…），没加载」，同一件事说两遍；改成「<名字> <版本>：<原因>」。
- **S2**：「这个插件现在这一版的加载问题」收成 `plugin-candidates.ts` 的 `currentLoadProblemOf`，插件列表和操作（重新装一次、导入放行）都调它，不再各筛一遍。
- **S3**：「没连上主机」只在 `models/plugins.ts` 的 `withHost` 一处判：`callHost`、`withHost` 改收插件市场，导出 `sendFlow(market, retry)`；`installPluginFromElsewhere` 只剩「`sendFlow` 发装、打开到步骤卡」两步。
- **S4**（主对话定做）：启动时换回系统插件、坏的那份没能移进废纸篓（挪进 `trash-pending/`）时，跟卸载、同号替换一样出「有 N 个文件夹没能移进废纸篓」。`readStoreCandidates` 带出 `pendingTrash`，交给插件市场；启动时要出的提示（移除了的系统插件、没进废纸篓的）收成 `plugin-notices.ts` 的 `startupNoticesOf`。
- **复审建议**（主对话定合前做）：`models/plugins.ts` 里 13 处都写成 `callHost(market, m, withHost(market, input))`，`withHost` 并进 `callHost`：它判「没有插件市场」「没连上」、补 `hostId`，调用的地方只传一次插件市场；对外签名照样按方法名检查入参。

### 留到以后

- 安装包自带的那份（第三版）：系统插件没有上一个时换自带的那份。
- 移除了的系统插件（设计第 10.10 节）的页签写「需要插件 <名字>」：列表里已经没有它、认不出名字，照旧「没有插件提供」。
- 不兼容、在等服务的画布占位写出具体原因：插件列表只有状态、不带原因，现在原因只在详情里。
- 开发版里插件仓那份被仓库插件顶替时，在页签上卸载、停用它，或导入同号的包，会经 `plugins.remove` 把正在跑的仓库插件也撤掉（一审 S5，以前就有）：顶替着的时候 `remove` 不该碰仓库插件。
- `local-import.test.ts` 里同号替换出错换回来的那组用例（`set-aside`、`place`、`record`）只从导入进；重新装一次走的是同一段 `replaceAndUse`，以后要守 `swapInOne` 的判断再加从 `reinstall` 进的一组（一审可选项）。
- 诊断原因里的 `reason`（如 `file-hash`）原样写给人看（以前就有）。

## 已定的默认

| 默认                                                                                                                    | 为什么                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 不兼容、在等服务的画布占位不写原因，写「跟软件或它要的插件对不上」「要的服务还没装」，带「看详情」                      | 插件列表里这两种只有 `state`、没有原因字段，页面再照着算一遍就是写两份；详情里写着原因             |
| 画布上文件被改过的占位只给「看详情」，不直接「重新装一次」                                                              | 修法有三种（重新装、导入、更新），详情和提示已经按 `repairOf` 给；画布上只放一种出路，免得两处各算 |
| 列表里没装、但注册表里有人声明这个组件的，不画「需要插件」                                                              | 开发版的仓库插件不在 `installed.json` 里，列表上看着是没装的，其实在跑                             |
| 系统插件加载前核出接口级别对不上（`api-too-new`、`api-too-old`）不换回上一个，只记成不兼容                              | 设计第 10.2 节说的是文件对不上；接口级别对不上是另一回事（软件降级），这份不扩                     |
| 文件被改过的那条提示：总清单里有新版本时出路先给「更新」                                                                | 更新也会换掉坏的那份；跟卡上「有新版本先给更新」的顺序一致                                         |
| 卡上「文件被改过」的状态字改成「文件被改过，没加载」                                                                    | 原来写「文件被改过，重新装一次」，现在主操作那一格就是「重新装一次」，两处不重复                   |
| 「重新装一次」的步骤卡标题沿用「安装、更新」（`flow: market`）                                                          | 走的就是装的那条路；主按钮写「重新装一次」                                                         |
| 0257「不兼容、等待、文件被改过的卡主操作是看详情」那条默认，文件被改过的这一半由本需求取代                              | host 现在能同版本重装了                                                                            |
| 页面单测的假本机 host（client-core 的 `createTestLocalHost`）：插件列表默认是装着的插件，没装的要明说（`notInstalled`） | 原来造的都是没装的（没有 `version`），新规则下会被当成「需要插件」                                 |

## 验收记录

| 验收         | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1、A2、A7   | `apps/host/src/plugin-operations.test.ts`「A1、A2、A7：演示卡的 page.js 被改过，重起 host：……」：真 host 进程、假 GitHub，装好演示卡后停 host、改 `page.js`、重起：`welcome` 里没有演示卡、列表 `damaged` 带 `files-tampered`/`file-hash`/`page.js`、提示只有一条 `damaged`、`installed.json` 里演示卡那一项没变；`reinstall` 出卡 `change: reinstall`，确认后 `running`、提示没了、登记回来、坏的那份进了测试的废纸篓 |
| A2（拒的）   | `packages/host-core/src/plugins/market/local-import.test.ts`「重新装一次（需求 0260）」两条：没装 `NOT_FOUND`、文件没坏 `CONFLICT`、接口级别对不上不算坏、总清单里没有 `NOT_FOUND`、总清单是别的版本 `INVALID_INPUT`；坏了、总清单正好是这一版开一次装的操作，取消后什么都没变                                                                                                                                         |
| A3           | `local-import.test.ts`「已经装了、可现在这一版文件坏了（需求 0260）」：不报 `already-installed`，确认后撤掉、换上，坏的那份进废纸篓，`previous` 不动                                                                                                                                                                                                                                                                   |
| A4           | `plugin-operations.test.ts`「A4：演示服务 v2 的 host.js 被改过、留着 v1，重起 host」：换回 v1 回声照常、`fallback` 原因 `files-tampered`、不记 `skipped`、v2 进废纸篓、`hasUpdate` 照常、提示是 `fallback`；`plugin-candidates.test.ts`「系统插件现在这一版文件坏了」三条（换回、没有上一个、上一个也坏了）；`installed-record.test.ts`「加载前核不过」两条                                                            |
| A5           | `plugin-operations.test.ts`「A5：开着的时候演示卡的 page.js 被改了，停用再启用」：启用时核不过，列表 `damaged`、提示 `damaged`、注册表只有演示服务；`plugin-list.test.ts`「加载前没核过」（文件坏了 `damaged`、接口级别 `incompatible`、停用着的照旧 `disabled`）和 `damaged` 提示那条；`plugin-service.test.ts`「加载前没核过的」                                                                                     |
| A6           | 「界面插件」页签：`plugin-cards.test.ts`「文件被改过（需求 0260）」、`plugin-notices.test.ts`「文件被改过（需求 0260）」、`plugin-detail.test.ts`「文件被改过、总清单里正好是这一版」、`plugin-confirm.test.ts` 主按钮那条（`reinstall`）；画布：`packages/workbench/src/card/tab-body.test.tsx`「文件被改过、不兼容、在等服务（需求 0260，设计第 14.6 节）」                                                          |
| A6b          | `plugin-operations.test.ts`「出入第 8 条：系统插件的后台部分写了 requires 也调不到要亲手点的 install、reinstall」：两个都回 `PERMISSION_DENIED`                                                                                                                                                                                                                                                                        |
| A8           | `tab-body.test.tsx`「卸载了（需求 0260，验收 35 的页面那半）」（「需要插件 稍后便签（已卸载）」、点「安装」发 `install` 并打开到详情和装的那一步、装回来画回原来的字）、「从没装过（需求 0260）」（能装「安装」、装不了「看详情」、注册表里有人声明的不算没装）；列表里认不出的「没有插件提供」由 0255 那条守着                                                                                                        |
| 出入第 9 条  | `views/plugins-view.test.tsx`「从本地导入的路径框」两条：点「从本地导入…」先问「下载」目录、回来以后才开卡、起始路径带在参数里；卡建出来时起始路径就在框里，输入的就是框里的，卡自己不问主机（按旧写法两条都会挂：旧的先开卡、卡自己再问）；端到端「从本地导入个人插件…」先等框里有起始路径再填，连跑 5 遍都过，settings、plugins 两组 36 条一起跑也过                                                                 |
| 出入第 10 条 | `plugin-candidates.test.ts`「开发版里被仓库插件顶替的」（文件坏了也不核不记、系统插件不换回、不进废纸篓）；`plugin-list.test.ts`「开发版里被仓库插件顶替」（`shadowed`、`shadowedBy: repo`、不当成文件坏了，停用着的、记着没核过的也一样）；`plugin-service.test.ts`「开发版里被仓库插件顶替的」（`useStoreVersion` 不碰插件仓、注册表不变、不记）；`tab-body.test.tsx`「开发版里被仓库插件顶替」（照常画、没有占位）  |
| 出入第 11 条 | `tab-body.test.tsx`「起不来被自动停用（需求 0260，设计第 7.2、14.6 节）」：写「稍后便签 有问题，已停用」带「看详情」、打开到详情，重新加载后画回原来的字                                                                                                                                                                                                                                                               |
| 出入第 12 条 | `workbench.test.tsx`「空画布正中（设计第 7.4 节，验收 1，需求 0260）」：没插件写「还没有装插件」、「去装插件」打开「插件」页签，列表里有装着（停用的）插件就提示右键新增；首次打开、英文、删掉最后一张画布三条跟着改成没插件时的那句；端到端 `settings/plugins-tab.spec.ts`「0 个插件：空画布正中写「还没有装插件」……」（不带夹具的页面，跑 2 遍都过）；整套 Chromium 端到端 202 条都过                                |
| 一审 M1、S1  | `plugin-list.test.ts`「系统插件因文件被改过换回（需求 0260 一审 M1）」（`fallback` 提示带 `reason`、`file`）；`installed-record.test.ts`、`plugin-candidates.test.ts` 换回那几条记全原因；`views/plugins-view.test.tsx`「文件被改过（需求 0260 一审 M1、S1）」（换回的、没加载的两句都写全、只写一次，没有空括号）                                                                                                     |
| 一审 S4      | `plugin-candidates.test.ts`「坏的那份移不进废纸篓（一审 S4）」（挪进 `trash-pending/`、不直接删、`pendingTrash` 是 1）；`plugin-list.test.ts`「启动时发生的事（需求 0260 一审 S4）」                                                                                                                                                                                                                                   |
| A9           | `tests/e2e/plugins/demo-card-lifecycle.spec.ts`「卸载演示卡：画布上它的卡变成「需要插件 演示卡（已卸载）」……（验收 35 的界面那半，需求 0260）」：连跑 3 遍都过；`tests/e2e/plugins`、`settings/plugins-tab.spec.ts`、`storage` 共 47 条一起跑也过                                                                                                                                                                      |
