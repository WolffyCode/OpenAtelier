# 0244 插件机制骨架：检索、下载、校验

> **状态：** 已完成
> **分支：** `feat/skeleton-index-fetch`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版从 GitHub 上的总清单找插件、下包、核过才装（《插件机制实现方案》块 F 的 K8，维护者 2026-12-10 确认方案；设计第 9、10 节）。这份做装之前的三件：**检索**（读总清单里的插件条目，按这台主机算每个插件能不能装、有没有新版本、撤没撤回）、**下载**（续传、取消）、**校验**（K2 的五关校验）；外加「总清单和安装包里都没有的系统插件，启动时移除」（设计第 10.10 节，它要用总清单，所以跟检索一起做）。装、更新、退回、卸载的编排和确认卡在 K9。

总清单由共用检查 `ReleaseIndexFeed`（需求 0240）拉、核签名和序号，软件和插件两边订；插件条目在整份解析时当未知内容，由这里逐条解析（需求 0238）。

## 用户场景

1. 共用检查拉到新的总清单：插件这边逐条读插件条目，按这台主机算出演示服务、演示卡能不能装、有没有新版本，交给「界面插件」页签（拼成整条列表归 K9）。
2. 总清单里有一条读不懂的插件条目（字段不对、`kind` 不认识）：只跳过这一条、记一条诊断，软件照常更新，别的插件照常列出。
3. 离线：用上一份核过的总清单，写上次检查的时间。
4. 点「安装」后下包：下到一半断网，下次接着下；点「取消」，下了的删掉。
5. 下完核五关：包被改过、签名不对、多文件、符号链接、越界路径、跟条目对不上、冒充系统插件：拒，写清原因，什么都没变。
6. 两个 demo 全部撤回以后重启：总清单里没有演示服务了，它被移除，数据进废纸篓。

## 验收标准

- [x] A1：`PluginCatalog` 订 `ReleaseIndexFeed`（开发版、alpha 没有 feed，就只有空的检索结果），按软件的通道读 `plugins.<id>.<beta|release>`，逐条 `pluginEntrySchema.safeParse`；坏一条只丢这一条、记一条警告日志（同一份总清单的同一条只记一次；不进插件的诊断列表），别的照用（设计验收 36 的列表那半）。
- [x] A2：按这台主机算每个插件的 `latest`（0238 冻结的 `latestPluginSchema`）：`isInstallable` 和 `blockedBy`（要先更新软件：接口级别不在本机范围、`minApp` 比本机新；要先装系统插件：`requires.plugins` 里硬依赖的，本机没装够版本、总清单里也没有够版本的）；有没有新版本（比现在用的新、不是跳过的那版）；`withdrawn`（现在用的版本在总清单顶层 `withdrawn.plugins.<id>` 里）；`index` 状态（`fetchedAt`、`sequence`、`isChecking`、`error`）；变了通知订阅方（设计验收 3、9 的列表那半）。
- [x] A3：`ReleaseIndexFeed` 的失败结果带 `kind`（`network`、`http` 带状态码、`invalid`、`signature`、`stale`），加 `isChecking()`；软件更新现有测试原样过。
- [x] A4：`PluginDownloads`：下到 `staging/downloads/<文件名>.part`，下完改名；断网、超时 `.part` 留着，下次用 `Range` 接着下；取消删掉下了的；服务器给的比条目写的多，马上停下、删掉、报错（共用的 `downloadTo`，软件更新一样受益）；host 启动时 `staging/` 下除了 `downloads/` 都删（崩在解包和放好之间留下的 `unpack-*`），`downloads/` 里删掉不是总清单里哪个插件最新那一版的包（设计验收 14）。
- [x] A5：五关校验：下完按条目的 sha256 拆包（K2 的 `unpackPluginPackage`，带 `expectedSha256`）、再调 `verifyPluginPackage`（带总清单的条目），没过删包、写清原因、什么都没变（设计验收 20 的包那几项）。总清单序号变小沿用共用检查：整份不用，用上一份核过的（验收 20 最后一项）。
- [x] A6：启动时移除：有一份能用的总清单时，总清单里没有、安装包里也没有的系统插件，经状态机 `removed` 移除：删版本目录，数据进废纸篓；一份能用的总清单都没有时什么都不删；仓库插件不受这条管（设计验收 32）。
- [x] A7：盘上副作用（`delete-version`、`trash-version`、`trash-data`）的执行只此一份，在 `PluginStore` 旁边；`trash-data` 经配置服务、状态服务各自的公开方法拿「这个插件的文件在哪」，不自己拼路径。

## 设计

### 文件

| 东西                                                                            | 在哪                                                                                                                 |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 检索：`PluginCatalog`、纯函数 `latestPluginOf`                                  | `packages/host-core/src/plugins/market/plugin-catalog.ts`                                                            |
| 下载：`PluginDownloads`                                                         | `packages/host-core/src/plugins/market/plugin-downloads.ts`                                                          |
| 下载加五关校验：`fetchVerifiedPlugin`                                           | `packages/host-core/src/plugins/market/fetch-verified.ts`                                                            |
| 启动时移除：`removeDelistedSystemPlugins`                                       | `packages/host-core/src/plugins/market/remove-delisted.ts`                                                           |
| 盘上副作用的执行：`applyDiskEffects`                                            | `packages/host-core/src/plugins/store/disk-effects.ts`                                                               |
| 插件仓建 `staging/`：`PluginStore.ensureStaging()`                              | `packages/host-core/src/plugins/store/plugin-store.ts`                                                               |
| 「这个插件的文件在哪」：`HostConfigService.filesOf`、`HostStateService.filesOf` | `packages/host-core/src/config/host-config.ts`、`state/host-state.ts`                                                |
| 共用检查的失败种类、`isChecking()`、`onCheckingChange()`                        | `packages/host-core/src/updates/release-source.ts`、`release-signing.ts`、`release-http.ts`、`release-index-feed.ts` |
| 装不了的三个新诊断码                                                            | `packages/sdk/src/plugin-api.ts`                                                                                     |
| `IndexStatus`、`LatestPlugin` 类型                                              | `packages/protocol/src/plugins.ts`（0238 冻结的 schema 旁边加类型别名）                                              |

### 接口

```ts
// 检索：订共用检查（可以没有），按软件的通道读条目
new PluginCatalog({ feed, channel, host: { appVersion, pluginApi: { host, page }, platform }, logger });
catalog.start(); catalog.stop();
catalog.entries(): ReadonlyMap<PluginId, PluginEntry>;          // 这个通道读得懂的
catalog.latestOf(id, installed): LatestPlugin | null;            // 按本机算好 isInstallable / blockedBy
catalog.hasUpdate(id, installed): boolean;                       // 比现在用的新、不是跳过的
catalog.withdrawalOf(id, version): { reason, at } | undefined;
catalog.indexStatus(): IndexStatus;                              // fetchedAt、sequence、isChecking、error
catalog.isListed(id): boolean;                                   // 总清单里有没有它（读不懂的也算有）
catalog.hasUsableIndex(): boolean;
catalog.onChange(listener): () => void;

// 下载
new PluginDownloads({ store, baseUrl, agent });
downloads.download(entry, { signal, onProgress }): Promise<{ file, size, sha256 }>;  // CANCELED、NOT_FOUND、网络错原样
downloads.discard(entry); downloads.sweep(latestEntries): Promise<number>;

// 在线装的下载和五关校验：没过删包和解开的目录，回诊断（bad-package、package-mismatch、bad-signature、impostor……）
fetchVerifiedPlugin({ downloads, store, id, entry, expectation: { publicKey, pluginApi }, signal, onProgress })
  : Promise<{ ok: true; directory; manifest; kind } | { ok: false; problem }>;

// 启动时移除；盘上副作用
removeDelistedSystemPlugins({ store, catalog, dataLocators }): Promise<{ removed: { id, name }[]; pendingTrash }>;
applyDiskEffects(store, effects, dataLocators): Promise<{ pendingTrash; runtimeEffects }>;
type PluginDataLocator = (id: PluginId) => readonly string[];   // 接线时传 [config.filesOf, state.filesOf]，K14 加密钥

// 共用检查
type LatestIndex = { ok: true; index } | { ok: false; kind: IndexFailureKind; status?: number; problem: string };
feed.isChecking(): boolean; feed.onCheckingChange(listener: (isChecking: boolean) => void): () => void;
```

**装不了的原因按顺序报第一个**：接口级别比本机最老的还老（`api-too-old`，要更新插件）→ 比本机最新的还新（`api-too-new`）→ `minApp` 比本机新（`app-too-old`）→ 没有给这台机器的包（`no-package-for-platform`）→ 硬依赖的系统插件本机没装够版本、总清单里也没有够版本的（`missing-system-plugin`；总清单里有就不挡，确认卡上一起装，K9）。

**接进 host 启动（K3、K8 里后合进集成分支的那份做）**：host 起来时，在插件起来之前：`PluginStore.startUp()` → 共用检查 `start()` → `PluginCatalog.start()` → `removeDelistedSystemPlugins`（数据位置传配置服务、状态服务的 `filesOf`）→ `PluginDownloads.sweep(catalog.entries() 的值)`。开发版、alpha 没有共用检查，检索结果是空的，也就什么都不移除。

## 跟方案的出入（主对话 2026-12-11 定）

| 出入                                                                                                                                                                                                 | 为什么                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PluginCatalog` 只出总清单那半：`latest`、`withdrawn`、有没有新版本、`index` 状态、变化通知；拼整条 `MarketPlugin`、实现 `list` 话题归 K9                                                            | 方案写「拼出市场列表」，可整条里的 `activation`（K5）、`capability`（K6）、`operation`（K9）、`state` 都在别人手里，K8 拼就得填假值；`operation` 在 K9，最后一块在它手里 |
| 共用检查 `ReleaseIndexFeed` 加失败的 `kind` 和 `isChecking()`                                                                                                                                        | 0238 冻结的 `index` 状态要它们，现在只有一句中文原因、在途不对外；从中文原因猜种类靠不住。这是原软件更新线的代码，送审时审核员专核这几行，并核软件更新现有测试原样过     |
| 盘上副作用的执行只写一份，放在 `PluginStore` 旁边；`trash-data` 经配置服务、状态服务各加一个公开方法取路径；K14 往里加密钥那一项，K9 卸载复用；`stop`、`start`、`cancel-operations` 归 K5、K9 的编排 | 状态机 `removed` 要执行副作用，现在没人执行；数据在配置、状态服务的地盘上，不伸手拼它们的路径。启动时移除发生在插件起来之前，用不到 `stop`                               |
| 共用的 `downloadTo` 收到的比 `totalBytes` 多就马上停写、删掉文件、报错（0244 一审，主对话定）                                                                                                        | 原来一直往下写、最后靠 sha256 拒，服务器多发多少就写多少，盘可能先满；软件更新一样受益，它原有的测试原样过、给用户看的文案一个字不变                                     |
| `staging/` 的清理归 K8 的 `sweep`：启动时除了 `downloads/` 都删，由插件仓的 `clearStaging` 删（先解除只读）；核包抛错时 `fetchVerifiedPlugin` 也删解开的目录（0244 一审，主对话定）                  | 设计第 10.1 节「`staging/` 里除了还能续的 `.part` 都删」原来没人做，崩在解包和放好之间的 `unpack-*` 会一直攒着                                                           |
| 同一个插件同一时间只下一次，由 K9 的操作队列保证，`PluginDownloads` 不另加锁（主对话定）                                                                                                             | 一台主机一个队列、一次只换一个；两次同时下会写同一个 `.part`                                                                                                             |
| K8 交可单测的类和「启动时移除」函数；**接进 host 启动由 K3（0242）、K8 里后合进集成分支的那份来做**                                                                                                  | `PluginStore` 还没接进 host，K3 会接；谁先合都不用等谁                                                                                                                   |

## 已定的默认

| 默认                                                                                                                                                                                                                                                         | 理由                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| 这台机器在 `files` 里的键 `HOST_PLATFORM`、附件地址 `releaseAssetUrl` 从软件更新里提出来放进 `release-http.ts`，软件和插件两边共用；`files` 里纯 JS 的键 `ANY_PLATFORM` 和「先找本机平台、没有再找 any」的 `pluginFileOf` 放进 protocol 的 `plugin-entry.ts` | 同一条规则只此一份；`any` 是条目格式的一部分，流水线写、host 读                         |
| 下载已经完整（大小对）的包不再下，交给五关校验核 sha256                                                                                                                                                                                                      | 校验没过才删；省一次下载                                                                |
| 失败种类在 0238 列的五种之外加 `internal`（检查本身出错）、`stopped`（检查已停）；latest 没跳到任何清单（还没发布过）算 `http`、不带状态码                                                                                                                   | 线上按「只追加」收字符串；这两种原来也是单独的一句原因                                  |
| 共用检查除了 `isChecking()` 再加 `onCheckingChange()`：开始拉、拉完各报一次                                                                                                                                                                                  | 只有 `isChecking()` 时，拉的那一下没人知道，列表上的「正在检查」出不来                  |
| 读不懂的插件条目也算「总清单里有它」，不据此移除系统插件                                                                                                                                                                                                     | 那是这一版软件读不懂，不是被撤下了                                                      |
| 启动时移除先写 `installed.json` 再删目录、移数据；`installed.json` 读不出时什么都不动                                                                                                                                                                        | 中途崩了留下的版本目录由下次启动清孤儿收拾；读不出时写下去会盖掉坏文件，K9 要先给它留底 |
| 移除后 `store/<id>/` 空目录留着                                                                                                                                                                                                                              | 下次装回来还用它；清孤儿只认版本目录                                                    |
| 「安装包里带的系统插件不移除」等安装包带插件包（第三版，0181）时加                                                                                                                                                                                           | 第二版的安装包不带插件包，现在加只能传一个永远空的集合                                  |
| 能力按风险从高到低排（`high`、`mid`、`low`）                                                                                                                                                                                                                 | 设计第 5.6 节；确认卡另外加的几行归 K9                                                  |
| 装不了的三个新诊断码 `app-too-old`、`no-package-for-platform`、`missing-system-plugin`；接口级别照旧用 `api-too-new`、`api-too-old`                                                                                                                          | 诊断码只追加；页面按码选文案                                                            |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `plugin-catalog.test.ts`「坏一条只丢这一条……（验收 36）」：五种读不懂（`kind` 不认识、缺字段、版本号不合规、外层不是两格）各跳过、各记一次，同一份再拉不重记；软件那边的订阅照常收到总清单；只在 release 通道发过的不算坏；「开发版、alpha 没有总清单」                                               |
| A2       | `plugin-catalog.test.ts`「能不能装」五条（都够、接口级别两头、`minApp`、没有本机的包、硬依赖的系统插件三种来源和可选的）；「列表那半」（最新一版、新版本、跳过的、撤回）；「拉总清单的情况」（`isChecking` 先后、时间和序号、失败带种类、上一份照用）；「离线」                                       |
| A3       | `release-index-feed.test.ts`「失败带种类」（404 那条连文案一起核：还是「网络不通，稍后再试（… 回了 404）」）（还没发布、签名文件缺了带 404、签名不对、序号回退、连不上）、「检查中 isChecking……」；软件更新原有测试全过，7 条断言只多了 `kind`                                                        |
| A4       | `plugin-downloads.test.ts`：下完的位置和大小、已下好的不再下；断网后 `Range` 接着下；取消删掉、回 `CANCELED`；没有本机的包不发请求；校验没过丢掉；启动时清旧包；「启动时清 staging/」（只读的解包目录也删）；`release-http.test.ts`「服务器给的比清单写的多」（停下、删掉、进度不超过清单写的）       |
| A5       | `fetch-verified.test.ts`：五关都过交出解开的目录；包被改过（`package-mismatch`）、签名不是我们的（`bad-signature`）、冒用官方 id（`impostor`）、多一个文件（`bad-package`）都拒，下的包和解开的目录都删；序号变小见 A3 和 `release-index-feed.test.ts` 原有的「签名不对和序号回退都不替换上一份缓存」 |
| A6       | `remove-delisted.test.ts`：撤下的系统插件被移除（记录、版本目录、数据进废纸篓），读不懂的条目算还在、官方插件不管；没有能用的总清单不动；`installed.json` 读不出不动                                                                                                                                  |
| A7       | `disk-effects.test.ts`：删版本目录（只读的也删）、版本和数据进废纸篓、起停和取消原样回；移不进废纸篓挪进 `trash-pending/`；`host-config.test.ts`、`host-state.test.ts` 的 `filesOf` 各一条                                                                                                            |
