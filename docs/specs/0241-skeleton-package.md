# 0241 插件机制骨架：插件包、产物清单、打包命令

> **状态：** 已完成
> **分支：** `feat/skeleton-package`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版不再把插件编进软件：一个插件的一个版本打成一个签了名的 `.oaplugin` 包，发到 GitHub Release，主机下载、核过以后放进插件仓（《插件机制实现方案》块 C 的 K2，维护者 2026-12-10 确认方案；接口见需求 0238）。这份做包的两头：

- **打包**：`pnpm package:plugin` 从仓库里一个第 2 版清单的插件目录，构建出前端部分、后台部分、`shared.js`，在 Node 里把插件跑一遍记下它登记的东西，生成产物清单、算指纹；跟上一次发布的指纹一样就报「不用发」，不一样才算版本号、打成 zip。签名是单独一步 `pnpm sign:plugin`：只读包的字节，不跑插件代码。`pnpm plugin:entry` 从包生成总清单里的插件条目。
- **拆包和核包**：`@openatelier/host-core/plugin-package` 导出 `unpackPluginPackage`（拒绝越界路径、符号链接、重名……）和 `verifyPluginPackage`（五关校验），在线装、本地导入、打包命令自查都用它。

现在仓库里没有 zip，软件包用 macOS 的 `ditto` 打和解（为了保住框架里的符号链接）；插件包要在 Linux 的 CI 上打，还要拒绝符号链接，所以另写。

## 用户场景

1. 流水线（K12）的构建作业对一个改过的插件跑 `pnpm package:plugin demo-card --previous <总清单里的指纹>`：只改了注释、只改了测试，回 `{ publish: false }`，不出包、不涨号；真改了代码，回 `{ publish: true, version, file }`，旁边是没签名的 `openatelier.demo-card-0.2.0-beta.oaplugin` 和它的产物清单。签名作业拿到这个包跑 `pnpm sign:plugin <包>`，原地换成签好的包。
2. 插件作者照常写 `ctx.components.register(…)`、`ctx.services.provide(…)`，不用在清单里再抄一遍组件、服务的契约；打包时记下来写进产物清单，壳子不跑插件代码就能登记它（设计第 3.3 节）。登记写在 `await` 后面、或者超过 5 秒，打包失败，说清是哪一条。
3. 主机装一个下载好的包（K9）、本地导入一个包（K10）：先拆到 `staging/unpack-*/`，包里有 `../x`、符号链接、`Page.js` 和 `page.js` 两个只差大小写的文件，拒；再五关校验：包的 sha256、签名、每个文件、跟条目一致和身份、接口级别，哪一关没过说清楚。
4. 有人把别人的插件改个 id 叫 `openatelier.x` 发出来，没有我们的签名：拒，「冒用官方 id」。
5. 流水线建 release 以后跑 `pnpm plugin:entry <包> --index <当前总清单>`，拿到条目 JSON 合进总清单；`requires.plugins` 照第 2.3 节推。

## 验收标准

- [x] A1：源清单的打包检查：第 2 版 schema（0238 的 `sourceManifestSchema`）之外，不认识的字段（`x-` 开头的放过）、保留字段、保留 id、系统插件开的口子漏写 `allow` / `takeover` / `risk`、系统插件提供的服务契约没写 `allow`、有后台部分却没写 `capabilities`、源清单声明的服务和口子在哪一侧跟构建出来的部分对不上，都打包失败，说清是哪个字段。
- [x] A2：构建：前端部分、后台部分、`shared.js` 各一个入口，共享模块（`SHARED_MODULES`、`APP_SHARED_MODULES`）一律不打进包；深路径 import 共享模块（比如 `@openatelier/sdk/src/x`）打包失败；入口引到插件目录里不进包的文件（测试、测试帮手、`src/` 以外的代码，跟发布单元同一份规则）或者插件目录外、又不在 `node_modules` 里的模块（工作区别的包），打包失败，说清是哪个文件；产物里没有注释、没有 sourcemap。
- [x] A3：记录登记：在 Node 里用替身 ctx 跑两侧的 `apply`，记下组件、卡片种类、提供的服务（连同契约描述）、往口子里插的条目、两侧 `use` 了哪些服务；开的口子的 `entry` 从入口导出的口子契约读成 JSON Schema。`apply` 返回 Promise、跑超过 5 秒、模块顶层碰 DOM、用了替身没有的 ctx 成员，打包失败。
- [x] A4：记下的跟源清单里写的合起来，对不上（同一个组件、服务、条目两边写得不一样，服务版本跟契约版本不一样，代码里提供了源清单没声明的服务，`use` 了 `requires.services` 里没写的服务）打包失败。
- [x] A5：产物清单：源清单加构建补的 `pluginApi`、`parts`、`registrations`、`activation`（系统插件 `startup`、组件 `component:<id>`、插进的口子 `extension:<口子>`，加上作者写的）、`inject`、`imports`（两侧从共享模块导入了哪些名字）、`hasNative`、`formats`、`files`、`fingerprint`、`version`、`build`、`changes`，能被 `productManifestSchema` 解析。
- [x] A6：指纹 = 文件的「路径 + sha256」按路径排好，加上去掉 `version`、`build`、`changes`、`files`、`fingerprint` 以后按键排好的产物清单，一起算 sha256。同一份源码打两次指纹一样；只改注释、只改测试文件，指纹不变；改一行代码，指纹变。
- [x] A7：`pnpm package:plugin <目录名或 id> [--previous <指纹>] [--out <目录>]`：指纹跟 `--previous` 一样时只打一行 `{ id, fingerprint, publish: false }`，不出包；不一样才用插件自己的发布单元（大版本标签 `major/<插件 id>@`、第 8.5 节的路径规则）算版本号，写进 `version`、`build`、`changes`；打成没签名的 `<id>-<版本>.oaplugin`，打一行 `{ id, fingerprint, publish: true, version, file }`。打出来的包自己拆、自己核一遍过了才算成。`pnpm sign:plugin <包>`：一开头读出 `OA_INDEX_SIGNING_KEY` 并从环境变量里删掉，签 `plugin.json` 的原始字节写 `plugin.sig`，重打成 zip（同一个包签两次字节一样），用 `signing.json` 的公钥自查过了才原地换掉原来的包；只碰包的字节，包里的插件代码不执行；已经签过的包不重签。（验收 29 的打包那半）
- [x] A8：zip：只用「存储」和「deflate」两种压缩，文件名 UTF-8；同样的文件打两次字节一样；`unzip -l` 列得出、`ditto -x -k`（访达用的那一套）解得开、读回来字节一样。
- [x] A9：`unpackPluginPackage(zip, stagingRoot)` 拆到 `staging/unpack-<随机>/`，回拆出来的目录和包的 sha256；拒：绝对路径、`..`、反斜杠、控制字符、不是 NFC、符号链接、目录和普通文件以外的东西、按 NFC 加不分大小写比重名、加密的、不认识的压缩方式、CRC 或长度对不上、条目越出文件、解开后总大小或文件数超过上限、不是 zip。拒了不留半个目录。（验收 20 的包那半）
- [x] A10：`verifyPluginPackage` 五关：① 包的 sha256 跟条目里这台主机该取的那个文件一样；② ③ 调 0239 的 `verifyPluginFiles`（签名、每个文件、多余文件、符号链接），不另写；④ 跟条目一致（id、版本、种类、指纹）和身份：`openatelier.` 开头没有我们的签名就拒，`kind: system` 要 id 前缀、我们的签名、总清单条目是 `system` 三条同时满足（本地导入没有条目，系统插件一律拒）；有我们的签名算官方，没有算个人；⑤ 用到的那一侧接口级别在软件公布的范围里。依赖和 `allow` 不在这里核（0238）。每一关没过回一条诊断，说清是哪一关。
- [x] A11：`pnpm plugin:entry (<包> | --manifest <产物清单> --file <附件信息>) --index <当前总清单>`：生成第 2.3 节的条目（`minApp` 除外，由 index 这一步算）；`requires.plugins` 照第 2.3 节推：硬依赖推成必需、可选的推成 `optional: true`、插的口子一律 `optional: true`、`openatelier.shell/…` 跳过，版本取总清单里提供方当前那一版；硬依赖的提供方总清单里没有，失败。
- [x] A12：路径带中文和空格（插件目录、输出目录、暂存目录、包里的文件名）上面每一条都照样过。
- [x] A13：`docs/plugins.md` 写清第 2 版插件怎么写、怎么打包，写插件的三条规矩（登记在 `apply` 里同步做、顶层不碰 DOM、记录 5 秒）和口子契约要从入口导出。

## 设计

### 插件目录（第 2 版）

照现在的约定：插件目录有源清单 `plugin.json`（`formatVersion: 2`）和 `package.json`，`package.json` 的 `exports` 定入口：`.` 是前端部分，`./host` 是后台部分，`./shared` 是 `shared.js`（只许声明）。有哪个入口就有哪一部分；前端部分 import 了 CSS 就有 `page.css`。目录里的 `LICENSE`、`THIRD_PARTY_NOTICES.md` 原样进包，`assets/` 由构建按引用带进去。

### 打包命令的顺序（设计第 8.2、10.7 节）

```text
读源清单、打包检查 ─► 构建（页面 / 后台 / shared，共享模块 external）─► 构建记录用的 Node 包 ─► 子进程里记录登记（5 秒）
  ─► 跟源清单合起来 ─► 产物清单（不含 version、build、changes）─► 指纹 ─► 跟 --previous 比
       一样：{ publish: false }，停
       不一样：算版本号 ─► 写 version、build、changes ─► 打 zip ─► 自己拆、自己核 ─► { publish: true, … }

签名（另一个命令、另一个进程）：拆包 ─► 先自查没签的包 ─► 签 plugin.json 原始字节 ─► 连同 plugin.sig 重打 ─► 用软件认的公钥自查 ─► 原地换掉
```

- **构建**用 Vite 8 的库模式（底下就是 Rolldown，跟壳子同一套 JSX、CSS 模块处理）：前端部分按浏览器条件、后台部分和 `shared.js` 按 Node 条件，共享模块和 Node 内置模块 external，`output.comments: false`、`experimental.attachDebugInfo: 'none'`、不出 sourcemap，CSS 压缩（Vite 在 CSS 里留的 `/*$vite$:1*/` 记号要 `cssCodeSplit: true` 才会被它自己去掉）。块放 `chunks/`，资源放 `assets/`。
- **进包的源文件都要在发布单元里**（设计第 8.5 节，一审 M3）：构建结束时（Vite 插件的 `buildEnd`，`this.getModuleIds()`）把每个打进来的模块核一遍：去掉虚拟模块（`\0` 开头）、external（不是绝对路径）和查询串；在 `node_modules` 里的是第三方依赖，放过；插件目录里的按 `plugin-units.ts` 的 `isPackagedSource` 核，它跟发布单元用同一份「会进包」列表；插件目录外、又不在 `node_modules` 里的（工作区别的包）也拦下。不然入口引了测试帮手，只改它时按路径规则不涨号、指纹却变了，同一个版本号两份内容。
- **两侧从共享模块导入了哪些名字**用 Vite 导出的 `parseAst` 读构建出来的文件得出（Vite 交出来的块对象上没有 `importedBindings`，实测）。
- **记录登记**：生成一个入口，把插件的两侧入口、`shared` 入口和记录器一起打成一个 Node 包（按 Node 条件、全部打进去、只留 Node 内置模块），子进程里跑，5 秒杀掉。替身 ctx 只有设计定的那几样：`components.register`、`cardTypes.register`、`services.provide`、`services.use`、`extensions.contribute`、`extensions.read`，碰到别的成员就报「打包时没有 ctx.X」。插件代码、sdk、zod 在同一个包里，记录器拿到的契约对象跟插件用的是同一份 zod，`z.toJSONSchema` 才认得。页面那份共享模块在 Node 里 import 不了的问题（技术验证 `spike/plugin-bundles` 第 4 件：ui 的依赖有浏览器版顶层碰 `document`）按 Node 条件打包就绕开了，实测现有的文件选择器插件这样打出来能在 Node 里 import。
- **口子契约从哪来**：`ctx.extensions.read` 收的是名字（0238 冻结），所以开口子的插件要从某个入口（一般是 `shared`）导出 `defineExtensionPoint` 的结果；记录器在入口的导出里按名字找，源清单 `provides.extensionPoints` 里有、导出里找不到的，打包失败。
- **版本号**：插件的发布单元 `pluginReleaseUnitOf(目录)`（`scripts/plugins/plugin-units.ts`）交给 `scripts/release/versions.ts` 的 `computeVersion`，通道按当前分支（`releaseChannelOfBranch`），完整版本号用 `fullVersionOf`。

### 包和 zip（设计第 8.1 节）

包里：`plugin.json`（产物清单）、`plugin.sig`（签名那一步加上）、`page.js`、`page.css`、`host.js`、`shared.js`、`chunks/`、`assets/`、`LICENSE`、`THIRD_PARTY_NOTICES.md`。条目按路径排好、时间一律写 1980-01-02、只用存储和 deflate，同样的文件打出来字节一样。

zip 自己写一个只读写「存储 + deflate」的小实现（`packages/host-core/src/plugins/package/zip.ts`，Node 自带的 `zlib`），不加依赖。拆的时候按条目流式解压写盘（`createInflateRaw` → 边数字节边算 `crc32` → `createWriteStream(wx)`），超过中央目录写的长度立刻停，不把条目整个读进内存（一审 S1，主对话升为必须改：1 MB 的包解成约 1 GiB，事件循环最长卡 1 毫秒、RSS 约 200 MB）。方案写的是先探 `fflate`：探过了（见「已定的默认」），打出来的包 `unzip -l` 列得出、`ditto` 解得开、字节一样，可它拆包的接口不给每个条目的外部属性，认不出符号链接，还要整个包读进内存；拒符号链接、按条目流式解开这两件都得自己读中央目录，那读写就一起写了。

### 签名（一审 M1，主对话定）

私钥 `OA_INDEX_SIGNING_KEY` 同时签总清单，漏了就是全部用户的更新通道。打包那一步要跑插件代码：构建时 Vite 会执行插件目录里的配置（postcss 那条已经写死空配置关掉），记录登记要在子进程里把两侧的 `apply` 跑一遍，插件打进来的 npm 依赖也一起跑；同一个进程里的代码还能改写 `crypto`，在签名时截走私钥，光删环境变量挡不住。所以签名拆成单独一步：

- `pnpm package:plugin` 不再收 `--sign`，只出没签名的包；
- `pnpm sign:plugin <包>`（`scripts/plugins/sign-plugin.ts`、`signing.ts`）一开头读出私钥、马上从 `process.env` 删掉（`takeEnvironment`），然后只碰包的字节：用 host-core 的 `unpackPluginPackage` 拆到临时目录、先自查没签的包（文件表、多余文件），读 `plugin.json` 的原始字节签名，按文件表连同 `plugin.sig` 用 `writeZip` 重打，用 `signing.json` 的公钥自查，过了才原地换掉（先拷到原包旁边再 rename，换到一半中断原包也不坏）。不 import 插件代码、不起 Vite、不起子进程；它只引 `self-check.ts`，不引连着 Vite 的 `packaging.ts`；
- K12 的流水线照这个分成「构建」「签名」两个作业：构建作业跑 `package:plugin`，拿不到私钥（不进 `publish` 环境）；签名作业在 `publish` 环境里，只拿构建作业交出的包跑 `sign:plugin`。插件代码跟私钥不在同一个进程、也不在同一个作业。

自查（`selfCheckPackage`）两步共用一份：拆开再 `verifyPluginPackage`；身份那关要总清单条目，自查没有，没签名时官方 id 拒成 `impostor`、系统插件拒成 `system-not-trusted`，这两种放过。身份那关一拒第五关就不跑，接口级别是构建时按 `PLUGIN_API_LEVELS` 写的，总在范围里，不另核。

### 拆包、核包（0238「设计」第 8 条，已按出入第 2 条原处改）

```ts
// @openatelier/host-core/plugin-package
export function unpackPluginPackage(zip: string, stagingRoot: string): Promise<Unpacked | Rejected>;
//   Unpacked = { ok: true, directory, sha256 }；Rejected = { ok: false, problem: PluginDiagnosticInfo }
export function verifyPluginPackage(
  unpacked: Unpacked,
  expectation: {
    publicKey: string | null;
    listed?: { id: PluginId; entry: PluginEntry; platform: string }; // 在线装时：条目和这台主机的平台
    pluginApi: { host: PluginApiRange; page: PluginApiRange };
  },
): Promise<VerifyResult>;
//   VerifyResult = { ok: true, manifest, kind } | { ok: false, problem }
```

- 解开后总大小上限 1 GiB、文件数上限 50000（引擎那种带 `node_modules/` 的包约 321.6 MB、18553 个文件，线 2 P1 量的）。
- 诊断码加在 sdk 的 `PLUGIN_DIAGNOSTIC_CODES`：`bad-package`（拆包拒了，`reason` 说哪一种、`file` 说哪个条目）、`package-mismatch`（跟条目对不上，`field`）、`impostor`（冒用官方 id）、`system-not-trusted`（系统插件三条不全）；接口级别沿用 `api-too-new`、`api-too-old`；第二、三关的码由 `verifyPluginFiles` 给（0239）。
- 这台主机该取哪个文件（先找自己的平台，没有再找 `any`）写成 protocol `plugin-entry.ts` 的 `pluginFileOf(entry, platform)`，核包和以后的下载（K9）都用它。

### 条目（第 2.3 节、设计第 9.1、10.7 节）

`plugin:entry` 出的是去掉 `minApp` 的条目（`minApp` 由 index 这一步读全部软件 release 算，K16）；`tag` 是 `plugin-<id>-v<版本>`；`kind` 有 `kind: system` 是 `system`，否则 `official`（总清单里只有我们发的）；`hasPage`、`hasHost` 按 `parts`；`files.any` 是 `{ name, size, sha256, fingerprint }`；`publishedAt` 取 `--published-at`，不给就是现在。

## 已定的默认

| 默认                                                          | 理由                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| zip 自己写「存储 + deflate」，不用 `fflate`                   | 探过 `fflate` 0.8.3：打出来 `unzip -l` 能列、`ditto -x -k` 解开字节一样、两次打字节一样；但拆包接口不给外部属性（认不出符号链接），`unzipSync` 要把整个包读进内存。自己读中央目录本来就要写，读写一起写、不加依赖；Node 24 自带 `zlib.crc32`。方案第 9 节风险表写的就是这条退路 |
| 构建用 Vite 的库模式，不直接调 Rolldown                       | Vite 8 底下就是 Rolldown；插件里有 CSS 模块、JSX，跟壳子用同一套处理，不另配一份                                                                                                                                                                                                |
| 记录登记把插件、sdk、zod 和记录器打成一个 Node 包在子进程里跑 | 同一份 zod，契约里的 schema 才能 `toJSONSchema`；子进程才杀得掉死循环（5 秒）；按 Node 条件打包绕开浏览器版依赖                                                                                                                                                                 |
| 口子契约要从入口导出                                          | `extensions.read` 收名字（0238 冻结），打包时拿不到契约对象；导出在 `shared` 里也正好给使用方 `import type`                                                                                                                                                                     |
| `formats` 先写空对象                                          | 配置分类、状态、组件内容现在都没有格式号；格式号从哪来跟确认卡的 `resets`（K9）一起定                                                                                                                                                                                           |
| `inject` 记两侧在 `apply` 里 `services.use` 的服务名          | `use` 拿门面跟登记一样在 `apply` 里同步做（三条规矩的第一条）；`use` 了 `requires.services` 没写的就打包失败，跟运行时「没有声明」一致                                                                                                                                          |
| 解开后总大小上限 1 GiB、文件数 50000                          | 防 zip 炸弹；引擎包约 321.6 MB、18553 个文件，留了余量                                                                                                                                                                                                                          |

## 跟方案、跟 0238 的出入（都经主对话 2026-12-11 同意）

1. **清单第 1 版的删除挪给 K3**（主对话 2026-12-11 同意）：0238「旧东西由谁删」表第 1、2 行原写 K2，可现在的运行时装载（host 的 `plugin-candidates.ts`、`plugin-entry.ts`，页面的 `installed-plugins-service.ts`、`plugin-roster.ts`）和 `check:plugins`、`new:plugin`、`write:plugin-schema` 都读第 1 版，`plugins/` 下现有插件全是第 1 版又冻结着；K2 删了就得在 K2 里重写装载、加待改造名单，那是 K3 的活。所以 K2 只做新的、不碰第 1 版的读法，也不加新旧之间的任何转换；K3 换运行时装载、加待改造名单的同一次改动里，把运行时读法、`check:plugins`、`new:plugin`、`write:plugin-schema`（连生成的 `plugin.schema.json`）一起换成第 2 版，sdk 的 `plugin-manifest.ts` 里第 1 版的东西一次删净。0238 的表在这份提交里原处改了归属。
2. **`verifyPluginPackage` 的入参**：0238 原写 `(dir, { publicKey, entry?, pluginApi })`。第一关要核包的 sha256，光给目录拿不到；条目里没有 id，核不了「跟条目一致」；条目的文件按平台放，要知道这台主机的平台。改成收 `unpackPluginPackage` 的结果（带包的 sha256），`entry?` 改成 `listed?: { id, entry, platform }`；这台主机取哪个文件写成 protocol 的 `pluginFileOf`，核包和 K9 下载共用。0238「设计」第 8 条在这份提交里原处改了。
3. **带 `node_modules/` 的包不在 K2**：设计第 8.1、15.2 节定的是跟第一个带原生模块的系统插件（引擎，第四版）一起做，骨架里没有插件能验。线 2 P1 的发现记在下面「以后」。
4. **锁文件那条路径规则归 K12**：第 8.5 节「`pnpm-lock.yaml` 里这个插件的依赖变了也算改动」要比锁文件内容，`ReleaseUnit` 只认路径；判断「这次给哪些插件构建」在 plan 那一步（K12），只改依赖时版本号怎么涨也在那里一起解决。K2 的发布单元只放路径能表达的规则。

5. **在线装先比对整包 sha256 再拆**（一审 S2，主对话定放 K2）：`unpackPluginPackage` 收可选的 `expectedSha256`，给了就先算整包 sha256 比对，对不上直接回 `package-mismatch`（`field: sha256`），自己写的 zip 解析器只碰签过名的条目对得上的包；在线装（K9）一定传，本地导入不传。比对只写一份 `packageHashProblem`，拆包前和核包第一关都调它。算哈希和解析用同一个句柄。
6. **签名单独一步**（一审 M1，主对话定）：方案写的是 `package:plugin --sign` 一步做完。打包那一步要跑插件代码（构建、记录登记），跟私钥同一个进程就挡不住插件拿私钥，所以拆成 `package:plugin`（出没签名的包）和 `sign:plugin`（只碰包的字节）两个命令，K12 的流水线分「构建」「签名」两个作业，见「设计」的「签名」一节。主对话写进方案。

## 以后

- 带原生模块、`node_modules/` 的包（引擎）：`pnpm deploy --prod` 用平铺布局（`node-linker=hoisted`），去掉 `.bin`，工作区包（`@openatelier/*`、`@cordisjs/*`）按共享模块当 external；按平台打包加 `--platform`。线 2 P1：默认布局 deploy 出 808 个符号链接，平铺还剩 46 个（都是工作区包和 `.bin`）；加载前核 321.6 MB / 18553 个文件，并发 32 约 0.8 秒（热缓存）。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1       | `scripts/plugins/product-manifest.test.ts`「源清单不对：…」五条、「系统插件的服务契约没写 allow」；`scripts/plugins/packaging.test.ts`「源清单：…」六条（不认识的字段、保留字段、保留 id、没写能力、服务版本、没声明的服务）                                                                                                                                                                                                                                                                                                                                                                                                   |
| A2       | `packaging.test.ts`「包里没有注释、没有 sourcemap，共享模块没打进去」「记录登记：深路径 import 共享模块」，「入口引的源文件都要会进包」四条（引了测试帮手、引了 src/ 以外的代码、引了工作区别的包都失败，第三方依赖照常打进包）；`plugin-units.test.ts`「插件目录里哪些源文件会进包」                                                                                                                                                                                                                                                                                                                                          |
| A3       | `packaging.test.ts`「最小插件：…登记、导入、触发条件、部分都记下了」「记录登记：apply 是 async / 模块顶层碰 window / 用了替身没有的成员」「记录超过 5 秒…」；口子 `entry` 读成 JSON Schema 见 `product-manifest.test.ts` 第一条                                                                                                                                                                                                                                                                                                                                                                                                |
| A4       | `product-manifest.test.ts`「组件、卡片种类两边写得不一样就失败」「服务的契约版本跟源清单不一样」「开的口子的契约没从入口导出、版本对不上」「use 了 requires.services 没写的服务」；`packaging.test.ts`「记录登记：use 了 requires 里没写的服务」                                                                                                                                                                                                                                                                                                                                                                               |
| A5       | `packaging.test.ts` 第一条（产物清单过 `productManifestSchema`）；`product-manifest.test.ts`「系统插件：…」「只有前端部分：…」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A6       | `scripts/plugins/fingerprint.test.ts` 四条；`packaging.test.ts`「同一份源码打两次指纹一样；只改注释、只加测试文件指纹不变…改代码指纹变」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| A7       | `packaging.test.ts`「同一份源码打两次…--previous 给它就不出包」；`scripts/plugins/signing.test.ts` 四条（打包命令出的官方包签好后核得过、算官方、签两次字节一样；包里的插件代码有副作用签名时不执行；私钥跟公钥对不上自查核不过、原包不动；已经签过的不重签）；`scripts/release/pipeline-environment.test.ts`「takeEnvironment 读出来以后环境变量里就没了」；`scripts/plugins/plugin-units.test.ts`（发布单元的路径规则）；命令行冒烟：临时插件放进 `plugins/` 跑 `node scripts/plugins/package-plugin.ts <目录名> --out <目录>` 出包，再按 id 带 `--previous <指纹>` 回 `publish: false`，`unzip -l` 列得出，跑完删掉临时插件 |
| A8       | `packages/host-core/src/plugins/package/zip.test.ts` 四条（读回字节一样、两次打字节一样、`unzip -t` / `-l`、macOS 上 `ditto -x -k` 解开中文空格文件名字节一样）                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A9       | `packages/host-core/src/plugins/package/unpack-plugin.test.ts`：拆好的回目录和 sha256；拒的每一种——路径穿越和不合规的路径 7 条（绝对路径、`..`、中间的 `..`、反斜杠、控制字符、不是 NFC、空段）、符号链接、管道、重名 5 条（同名、只差大小写、文件又当目录、只差大小写的目录、NFC）、总大小超限、文件数超限、压缩炸弹（写的长度比解出来的小）、坏 CRC（已写出的一起删）、加密、不认的压缩方式、没标 UTF-8 的非 ASCII 名、不是 zip、截断；每条都核暂存目录里不剩 `unpack-*`                                                                                                                                                     |
| A10      | `packages/host-core/src/plugins/package/verify-plugin.test.ts` 16 条：个人、官方、① sha256 和没有能取的文件、② 签名、③ 多余文件、④ 冒用官方 id、开发版没有公钥、系统插件本地导入拒、系统插件三条齐才过、跟条目对不上 4 种、⑤ 接口级别太新太旧、目录不在抛系统错误                                                                                                                                                                                                                                                                                                                                                              |
| A11      | `scripts/plugins/entry-draft.test.ts`：硬依赖、可选和口子、同一提供方一硬即必需、内核跳过、硬依赖找不到或版本不够失败、可选找不到跳过、条目加上 `minApp` 过 `pluginEntrySchema`、tag 写法；命令行冒烟：`node scripts/plugins/plugin-entry.ts <包> --index <总清单>` 出条目                                                                                                                                                                                                                                                                                                                                                     |
| A12      | 上面的测试路径都带中文和空格：打包测试的插件目录 `插件 打包 测试-*/插件 N`、输出目录 `输出 *`；拆包的包和暂存目录 `坏 包.oaplugin`、`暂存 目录`；包里的文件名 `assets/图 标.svg`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A13      | 读 `docs/plugins.md`「第 2 版：插件包和打包命令」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
