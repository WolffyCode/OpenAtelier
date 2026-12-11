# 0239 插件机制骨架：插件仓

> **状态：** 进行中
> **分支：** `feat/skeleton-store`

## 背景

插件机制第二版不再把插件编进软件，插件以签了名的包装进主机的数据目录（《插件机制实现方案》块 D 的 K4，维护者 2026-12-10 确认方案；接口见需求 0238「设计」第 6 条）。装上、更新、退回、卸载都要落到盘上的一个地方：哪个插件装着哪一版、上一版是哪一版、有没有在试用，版本目录放在哪、怎么防止被改、删的时候怎么删。这份就是那个地方：插件仓 `PluginStore` 和 `installed.json` 的状态机 `nextInstalled`。

现在没有插件仓：插件从仓库目录或打包进 host 的静态表读出来（`packages/host-core/src/plugins/plugin-candidates.ts`），那几条路由 K3 删。这份只写插件仓本身和它的测试，接进 host 的启动、装载、触发、装和更新由后面的 K3、K5、K9 做。

## 用户场景

1. 主机启动时，插件仓读 `installed.json` 知道每个插件该加载哪一版；上次崩在「版本目录放好了、记录还没写」之间留下的目录，移进废纸篓；上次没能移进废纸篓的，再试一次。
2. 装上、更新一个插件：解好、校验过的目录放进 `store/<id>/<版本>/` 并设成只读，再记进 `installed.json`；比上一版更旧的那一版目录删掉。
3. 写 `installed.json` 写到一半主机被杀，下次启动读到的是完整的旧记录或新记录，主机照常起来。
4. 加载一个插件之前，核它的签名和每个文件；有人改了、多放了文件，就不加载，说清是哪个文件。
5. 卸载时两个版本目录进废纸篓；这台电脑移不进废纸篓（没权限、不是 Mac、跨卷）就挪进 `trash-pending/`，下次启动再试，不直接删。
6. 测试不碰主人的废纸篓：废纸篓函数可以换掉。

## 验收标准

- [ ] A1：`nextInstalled` 照设计第 10.6 节的 14 条边改 `installed.json` 并回副作用，每条边都有单测；不认识的插件 id、跟当前版本对不上的事件不改任何东西。
- [ ] A2：`installed.json` 不存在、读不出、不是 JSON、格式号不对时都当成空的，并且标明「读不出」；读不出时启动不清孤儿、不动任何版本目录。
- [ ] A3：写 `installed.json` 时进程被杀（`SIGKILL`），下次读到的是完整的旧记录或新记录，不会是半份。
- [ ] A4：放进插件仓的版本目录是只读的（目录 555、文件 444）；同一个插件同一个版本号再放一份不同内容的，拒绝，原来的不动。
- [ ] A5：启动时清孤儿：`store/` 下 `installed.json` 不认的版本目录（不是任何插件的当前版本或上一版本）移进废纸篓；不扫 `trash-pending/`，不扫 `staging/`。
- [ ] A6：删只读的版本目录能删掉（先解除只读）；移只读的版本目录进废纸篓能移进去。
- [ ] A7：移进废纸篓失败时，目录挪进 `plugins/trash-pending/`，报出挪了几个；下次启动再试，成功的从 `trash-pending/` 消失，还不成的留着。
- [ ] A8：加载前核：文件被改过、少了文件、多了文件、有符号链接、签名对不上、目录里清单写的 id 或版本跟目录不一致，都不加载，说清原因和是哪个文件；完好的回清单和签名的情况（有效、没签）。（设计第 20.2 节验收 21）
- [ ] A9：数据目录的路径带中文和空格时，上面每一条都照样过。（验收 33 的插件仓那半）
- [ ] A10：「先写临时文件再改名」在 host-core 只有一份，状态文件和 `installed.json` 都用它。
- [ ] A11：版本目录的路径只从校验过的插件 id 和完整版本号拼，拼出来一定在 `store/` 下面。

## 设计

### 盘上的样子（设计第 10.1 节）

```text
$OPENATELIER_HOME/plugins/
├── installed.json      格式号 1，schema 见需求 0238「设计」第 6 条
├── store/<id>/<版本>/   放好以后只读
├── trash-pending/      没能移进废纸篓的：下次启动再试
└── staging/            下载、解包的临时目录（这份只管位置，清理归 K8）
```

### 接口

`packages/host-core/src/plugins/store/installed-record.ts`：需求 0238「设计」第 6 条的 schema、`StoreEvent`、`StoreEffect`；`nextInstalled(state, event)`；`readInstalled(text)` 把文件内容读成 `{ state, isReadable }`（`undefined` 是文件不存在）；`emptyInstalled()`。

`packages/host-core/src/plugins/store/plugin-store.ts`：

```ts
interface PluginStoreOptions {
  readonly home: string; // 数据目录
  readonly moveToTrash?: (path: string) => Promise<void>; // 默认 host-core 的 moveToTrash；测试换成移进临时目录
}
type PlaceResult = 'placed' | 'already-placed' | 'conflict';
type TrashResult = { kind: 'trashed' | 'missing' } | { kind: 'pending'; reason: string };
interface StartUpReport extends InstalledReading {
  orphansTrashed: number;
  pendingTrash: number;
}

class PluginStore {
  readonly paths: { root; installedFile; store; trashPending; staging };
  read(): Promise<InstalledReading>;
  write(state: InstalledState): Promise<void>; // 原子写，0600
  versionDirectory(id: PluginId, version: string): string; // 只从合规的 id、完整版本号拼，不合规就抛
  place(id, version, from: string): Promise<PlaceResult>; // 挪进 store 并设只读
  deleteVersion(id, version): Promise<void>; // 先解除只读再删（设计第 10.6 节第 1、6、12 条）
  trash(path: string): Promise<TrashResult>; // 先解除只读再移进废纸篓；移不进挪进 trash-pending/
  startUp(): Promise<StartUpReport>; // 读记录、重试 trash-pending/、读得出时清孤儿
  verifyBeforeLoad(id, version, publicKey: string | null): Promise<LoadVerification>; // 回界面用的诊断
}
```

`packages/host-core/src/plugins/store/verify-files.ts`：`verifyPluginFiles(dir: string, publicKey: string | null)`，照需求 0238「设计」第 8 条冻结的写：核 `plugin.sig`（签的是 `plugin.json` 的原始字节，`publicKey` 为 null 时不核签名、其余照核）、`files` 里每个文件的 sha256、不许多余文件、不许符号链接，路径和重名跟解包同一条规则（`isPluginFilePath`，按 NFC 加不分大小写比）。回 `{ ok: true, manifest, signature: 'valid' | 'none' }` 或 `{ ok: false, problem, file? }`，`problem` 是 `signature`、`file-hash`、`extra-file`、`missing-file`、`symlink`、`bad-path`、`duplicate`、`bad-manifest` 之一。先核签名再读清单。加载前核和装、导入时的校验（K2 第二、三关）共用这一份。

`packages/host-core/src/updates/release-signing.ts`（线 A 的代码）：导出 `signatureOf(签名文件)`、`isSignedBy(字节, 签名, 公钥)`，总清单的 `readSignedIndex` 改用它们，行为不变。

`packages/sdk/src/plugin-api.ts`：诊断码加 `crashed-during-trial`、`files-tampered`（`file`、`reason`）、`bad-signature`。

- 解除只读只有一处（`makeWritable`，私有）：删目录、移进废纸篓、清孤儿之前都走它。遇到符号链接不跟进去（`chmod` 会改到链接指向的地方）。
- 原子写提成 `packages/host-core/src/fs/atomic-write.ts` 的 `writeFileAtomically(path, text, mode)`，`state-files.ts` 改用它。

### 已定的默认

| 默认                                                                                                                                                                                                                                                                                                                                                               | 理由                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 清孤儿是移进废纸篓，不直接删                                                                                                                                                                                                                                                                                                                                       | 需求 0238「设计」第 6 条（设计第 10.1 节原写直接删，以 0238 为准）                                                             |
| `nextInstalled` 只在状态机自己知道该起停时回 `start`、`stop`：系统插件自动换回（起换回的那一版）、自定义插件起不来（停）、停用、移除、卸载。装上、更新、退回不回起停：之前在不在跑只有触发器知道，由 K9 照设计第 10.6 节第 1、10 条按「之前在跑」重起                                                                                                              | 状态机不记哪个插件在跑；回一个 `start` 会把没在跑的官方插件起起来                                                              |
| 不回 `notice`：自动换回、停用的原因记在 `fallback`、`problem` 里，插件列表照它显示                                                                                                                                                                                                                                                                                 | 提示和记录写两份会走样                                                                                                         |
| 同一个版本再放一次（内容一样）：只换记录，不挪目录、不删                                                                                                                                                                                                                                                                                                           | 「重新装一次」修被改坏的文件时，K9 先删掉坏目录再放                                                                            |
| 页面报起好（第 5 条）只看版本对不对得上、还没转正；「只有前端部分」由调的一方判断                                                                                                                                                                                                                                                                                  | `installed.json` 不记插件有几半                                                                                                |
| `verifyPluginFiles(directory, publicKey)` 只在这里写一份：加载前核调它，K2 的 `verifyPluginPackage` 第二关（签名）、第三关（每个文件、没有多余的）也调它；第一关（包的 sha256）、第四关（跟条目一致和身份）、第五关（接口级别），以及按签名重算插件种类、核 `openatelier.` 开头要有我们签名的身份纯函数，归 K2。装载时（K3、K5）拿这里回的签名情况调 K2 的身份函数 | 同一件事不写两份；维护者经主对话 2026-12-11 定                                                                                 |
| `verifyPluginFiles` 的返回比 0238 冻结的多三样，都是加出来的、不改冻结的那几样：过了另给读好的 `manifest` 和 `signature`（`valid` 有我们的签名、`none` 没签或开发版），没过另给 `file`；原因多一种 `bad-manifest`（`plugin.json` 不是合规的产物清单，冻结的那几种里没有这一种）                                                                                    | 装的那一步按签名核身份、加载前核要比 id 和版本，都要这两样，不然各自再读一遍清单、再核一次签名；清单读不出时不能谎报成别的原因 |
| 加载前核不过一律报 `files-tampered`（`reason` 是上面的原因，加上 `missing-directory`、`not-this-plugin`），只有签名不对报 `bad-signature`                                                                                                                                                                                                                          | 版本目录装的时候核过，加载前再核不过就是被改过；界面统一提示「文件被改过，重新装一次」                                         |
| 对任意字节核签名由这份从 `release-signing.ts` 导出：`signatureOf(signatureFileBytes: Buffer): Buffer \| undefined`、`isSignedBy(bytes: Buffer, signature: Buffer, publicKey: string): boolean`，只导出现有的那几行，总清单的 `readSignedIndex` 改用它们、行为不变；方案原排在 K12，改到这份                                                                        | K4 比 K12 早用到；这几行是线 A 的代码，送审时请线 A 一并看（维护者经主对话 2026-12-11 定）                                     |
| `staging/` 只定位置，启动时不在这里清                                                                                                                                                                                                                                                                                                                              | 下到一半的 `.part` 能不能续要看总清单，归 K8                                                                                   |
| `installed.json` 不存在算读得出（什么都没装过），启动时照常清孤儿；读不了、内容坏了才算读不出                                                                                                                                                                                                                                                                      | 文件不存在是正常的初始状态；真被删了，孤儿也是进废纸篓，找得回来                                                               |
| 版本号必须是完整写法（`isFullVersion`），不然拼不出版本目录                                                                                                                                                                                                                                                                                                        | 插件版本跟软件同一种写法（设计第 8.4 节）；顺带挡住 `..`、`/`                                                                  |
| 需求 0238 写成导出的 `installedVersionSchema`、`installedPluginSchema`、`uninstalledPluginSchema` 和两个类型先不导出                                                                                                                                                                                                                                               | 现在没有别处用，knip 报没人用的导出；K9 要用时再导出                                                                           |
| `trash-pending/` 里的名字是「随机串-原名」                                                                                                                                                                                                                                                                                                                         | 同名的（两个插件都有 `0.1.0-beta`）不会撞                                                                                      |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `installed-record.test.ts`「nextInstalled 每条边」：第 1～14 条各一到两个用例，另有「不认识的插件 id：每种事件都不改、没有副作用，传进来的那份也没被改」                                                                                                                                     |
| A2       | `installed-record.test.ts`「读 installed.json」4 种读不出；`plugin-store.test.ts`「installed.json 读不出：当成空的，启动时不动任何版本目录」                                                                                                                                                 |
| A3       | `plugin-store.test.ts`「写 installed.json 时进程被杀，下次读到的是完整的旧记录或新记录」：子进程轮流整份写约 10 MB 的记录，看到临时文件出现就 `SIGKILL`，5 轮里至少 3 轮留下了临时文件（杀在写到一半），每轮读回来都是完整的一份                                                             |
| A4       | `plugin-store.test.ts`「放进去以后只读…」                                                                                                                                                                                                                                                    |
| A5       | `plugin-store.test.ts`「启动时清孤儿…」                                                                                                                                                                                                                                                      |
| A6       | `plugin-store.test.ts`「只读的版本目录能直接删」「只读的版本目录能移进废纸篓，内容原样」；另用真的 `moveToTrash` 手动试过一次只读版本目录（回 `trashed`，原处没了），没留成用例：会往这台电脑的废纸篓里放东西                                                                                |
| A7       | `plugin-store.test.ts`「移不进废纸篓就挪进 trash-pending/…」                                                                                                                                                                                                                                 |
| A8       | `plugin-store.test.ts`「加载前核」：被改、少了、多了、符号链接、签名对不上（别的钥匙签、签完又改清单）、清单不是这个插件这一版、目录不在；「核一个解开的插件目录」：NFD 写的文件名（`bad-path`）、清单里按 NFC 加不分大小写重名（`duplicate`）、清单读不出（`bad-manifest`）、签名先于清单核 |
| A9       | `plugin-store.test.ts` 的数据目录都是 `…/插件 仓/数据 目录`                                                                                                                                                                                                                                  |
| A10      | `fs/atomic-write.ts`；`state/state-files.ts` 改用它，状态文件原有单测照过                                                                                                                                                                                                                    |
| A11      | `plugin-store.test.ts`「版本目录只从合规的 id 和完整版本号拼，越界的拼不出来」                                                                                                                                                                                                               |
