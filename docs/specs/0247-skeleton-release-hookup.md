# 0247 插件机制骨架：发布流水线发插件

> **状态：** 已完成
> **分支：** `feat/skeleton-release-hookup`

## 背景

插件机制第二版的插件跟软件分开发版（《插件机制实现方案》块 C 的 K12、第 5 节第 3 处）：每个插件自己一个版本号、自己一条预发布 release `plugin-<id>-v<版本>`。现在的发布流水线（0184、0228）只认软件：plan 只算软件的版本、`plan.json` 只有软件的三种结论，撤回只认 `app-v` 的 tag，软件的路径规则还把 `plugins/**` 算成软件的。K2（0241）已经有打包、签名两条命令，这份把它们接进流水线。

总清单里的插件条目、`minApp`、软件条目的 `hostPluginApi` 归 K16（验收 30 整条要 K16 才齐），这份不做。

## 用户场景

1. 维护者给演示服务合了一个 `feat:` 进 `alpha`，再把 `alpha` 合进 `beta`：流水线给演示服务单起一个构建作业，打出 `0.1.0-beta` 的没签名的包；签名作业只拿这个包签名；发布作业建预发布 release `plugin-openatelier.demo-service-v0.1.0-beta`，传包和产物清单。
2. 只改了演示卡的注释：版本号照规则涨了，构建作业比完指纹报「不用发」，不出包、不建 release，总清单不重发。
3. 只升了演示卡打进包的一个第三方依赖（`pnpm-lock.yaml` 里它的依赖变了，没改它的文件）：版本号也涨，构建出来指纹变了，照常发。
4. 演示服务发到第 11 版：重算总清单那一步把它最旧的那条 release 连 tag 删掉，每个插件只留 10 条。
5. 维护者撤回 `plugin-openatelier.demo-service-v0.1.0-beta`：跟撤回软件同一个工作流、同一种记号；重算的总清单顶层 `withdrawn.plugins` 里有这一版、原因、时间。

## 验收标准

- [x] B1：`plan.json` 换成新形状：软件一个结论（`publish` / `nothing`），每个插件一个结论（`build` / `nothing`），总清单一个结论（`rebuild` / `keep`）；每种结论一条单测，版本门禁不过的几种失败也各一条。
- [x] B2：插件的发布单元从起点标签 `major/<id>@<n>` 起算版本；没有起点标签的插件不发。
- [x] B3：`pnpm-lock.yaml` 里这个插件的依赖变了（它的 `importers` 那一段，或者它打进包的第三方依赖解析出的版本），或者插件构建工具 Vite 的解析变了，算改到这个插件，版本号跟着涨；锁文件里别人的依赖变了不算。sdk 的源码（`packages/sdk/src/**`，不算测试）也算插件的构建工具。
- [x] B4：构建：一个插件一个构建作业，跑 `package:plugin` 的同一个函数，跟上一次发布的指纹比；只改了注释报「不用发」（验收 29），真改了出没签名的包。构建作业不进 `publish` 环境、拿不到任何机密；打包那一步在没有网络的容器里跑（仓库只读、只有输出目录能写、没有令牌），容器外核过输出目录才上传。
- [x] B5：签名：一个插件一个签名作业，只下自己那个插件的构建产物；签之前只读包的字节核对它就是这次该签的那个包（产物目录里只有结果和这一个包、都是普通文件；id、版本跟 plan 一致；按清单和文件表现算的指纹跟构建结果一致、跟上一次发布的不一样；构建提交跟合进来的 alpha 提交的前 8 位全等），核过才用 `pnpm sign:plugin` 签；私钥只挂在签名那一步。
- [x] B6：发布：建预发布 release `plugin-<id>-v<版本>`，传签好的包和产物清单（产物清单从签好的包里取），再发布、不设 latest；发之前用软件认的公钥再核一遍包；上次留下的同名草稿先删，已经发布过的不覆盖。
- [x] B7：每个插件只留最近 10 条 release，在发总清单那一步清，删 release 连 tag 一起删。
- [x] B8：撤回、撤回的撤回认插件的 tag；重算总清单时插件的撤回记号写进顶层 `withdrawn.plugins.<id>`。
- [x] B9：软件的路径规则去掉 `plugins/**`，`versions.test.ts` 钉住的那份一起改。
- [x] B10：`release:sign-index` 读清单私钥改用 `takeEnvironment`，读出就从环境变量里删掉。
- [x] B11：〔流水线〕对着假 GitHub 把仓库里两个 demo 的 v1 走一遍：plan → 构建 → 签名 → 发布 → 留 10 条 → 撤回，用测试钥匙。
- [x] B13：插件的 `package.json` 不许有 `scripts`（打包检查拦）；除了 macOS 的软件 build，装依赖都不跑安装脚本；`plan.json`、软件的打包结果按 job 输出带的 sha256 核过才用；插件的作业失败不挡软件的总清单。
- [x] B12：软件更新的行为不变：软件那一半的测试原样过（只改读 `plan.json` 新形状的那几处写法）。

## 设计

### 流水线的作业

```text
plan ──┬─► build（软件，macOS，publish 环境）──► publish（软件）──┐
       └─► build-plugin（每个插件一个）──► sign-plugin（每个插件一个，publish 环境）──► publish-plugins ──┴─► index
```

| 作业              | 跑插件代码       | 机密                                 | 做什么                                                                                                                                                                                         |
| ----------------- | ---------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan`            | 不跑             | 没有                                 | 算软件的结论（照旧）、每个插件的结论（路径和锁文件规则算版本号 → 跟已发布的比）、总清单要不要重算；输出要构建的插件列表给后面的 matrix 用                                                      |
| `build-plugin`    | 跑（只在容器里） | 没有，不进 `publish` 环境            | `pnpm release:build-plugin` 在 `docker run --rm --network none` 里跑：读 plan 里这个插件的那一条，打包、跟上一次发布的指纹比，写构建结果；容器外 `release:check-plugin-build` 核输出目录再上传 |
| `sign-plugin`     | 不跑             | 清单私钥，只在签名那一步             | `pnpm release:check-plugin-build` 只读字节核包 → `pnpm sign:plugin <包>`                                                                                                                       |
| `publish-plugins` | 不跑             | 没有，只用工作流自带的令牌           | `pnpm release:publish-plugins`：用公钥再核一遍、建预发布 release、传包和产物清单；输出这次发没发插件                                                                                           |
| `index`           | 不跑             | 清单私钥，只在签总清单那一步（照旧） | 照旧；软件发了、线上总清单不是最新的、或者这次发了插件就跑；插件的作业只等跑完、不要求成功；发完清掉每个插件 10 条以外的 release                                                               |

为什么 plan 不跑插件代码：插件代码起的孙进程能活过它那一步（K2 审核查出来的），plan 写的 `plan.json` 和步骤输出（`is-publishing` 等）是后面所有作业的依据，跟插件代码在一个作业里，一个插件就能改掉别的插件、甚至软件的结论。所以指纹只在每个插件自己的构建作业里算，plan 只用不跑代码就能知道的东西（版本号、已发布的 release）定「要不要构建」。

插件代码碰得到什么（一审 M1、M2，主对话定）：

- **装依赖**：pnpm 装依赖时会跑工作区里每个包的生命周期脚本，插件目录也是工作区的包。插件的 `package.json` 不许有 `scripts`（`scripts/plugins/plugin-directory.ts` 的 `packageScriptProblemsOf`，打包检查调它，K3 把它接进 check:plugins）；除了 macOS 的软件 build（要装 node-pty），每个作业装依赖都带 `--ignore-scripts`，根上要的 `build:vendor` 单列一步。
- **本次运行的令牌**：GitHub 托管的 runner 有免密 sudo，打包时跑的插件代码有可能拿到这次运行的 `ACTIONS_RUNTIME_TOKEN`，删掉并重传本次运行的任何产物。所以打包那一步关进容器：`--network none`、`--rm` 前台跑，仓库和 plan 只读挂载，只有输出目录（`$RUNNER_TEMP/plugin-build/out`，不是 `$RUNNER_TEMP` 本身：那下面有给后面步骤传环境变量的文件）能写，只显式给 `HOME`、plan 的 sha256、让 git 认 `/repo` 是安全仓库的三个 `GIT_CONFIG_*`（有的 docker 挂载点属主对不上 `--user`，本机 colima 就是）这几个环境变量；镜像 `node:24.23.0-bookworm` 按 digest 钉住。容器外再核输出目录：只能有结果文件和这一版的包，都是普通文件（upload-artifact 会顺着符号链接传）。
- **经产物传的文件**：`plan.json` 用 plan 作业输出的 `plan-sha256`、软件的打包结果用 build 作业输出的 `result-sha256`，用它们的作业先核（`verifyPassedFile`）；作业输出只有写它的作业改得了。打包结果里写着 zip 的 sha256，`zipBesideResult` 照它核，zip 不另带。插件的构建产物在 matrix 里，作业输出没法按插件分开，靠的是容器和签名前的核对。

### 新的 `plan.json`

```ts
interface ReleasePlan {
  isPublishing: boolean;
  alphaCommit: string;
  app: { decision: 'publish' | 'nothing'; version: string; tag: string; changes: AppChange[] };
  plugins: Record<
    PluginId,
    {
      decision: 'build' | 'nothing';
      directory: string; // 相对仓库根，比如 plugins/demo-service
      version: string;
      tag: string;
      previousFingerprint: string | null; // 版本最高的那条已发布 release（撤回的也算）的指纹；没发过是 null
    }
  >;
  index: 'rebuild' | 'keep'; // 软件要发，或者线上的总清单不是最新的（原来的 refresh-index）
}
```

- 软件：`publish` 同原来；原来的 `unchanged` + 线上总清单不是最新的（`refresh-index`）变成 `app: nothing` + `index: rebuild`；原来的 `nothing` 是 `nothing` + `keep`。
- 插件：版本门禁跟软件同一个函数（没发过或比已发布的都大 → `build`；跟已发布的某一版一样、那一版的提交是祖先、附件齐 → `nothing`；其余失败）。没有起点标签 → `nothing`。
- 「发」还是「不用发」由构建作业的结果定（`{ id, fingerprint, publish: false }` 或带包的那种，就是 `package:plugin` 那一行）。

### 版本号

- `ReleaseUnit` 加可选的 `lockfile`：`{ importer: 'plugins/<目录>', rootPackages: ['vite'] }`。`computeVersion` 判断一个提交算不算改到：路径规则命中，或者这个提交改了 `pnpm-lock.yaml`、而且这个插件的「依赖足迹」跟第一父提交上的不一样。依赖足迹 = `importers['plugins/<目录>']` 整段 + 从它的 `dependencies`、`optionalDependencies` 出发、在 `snapshots` 里能走到的全部第三方包（`link:` 的工作区包不算，它们是共享模块或者打包检查不让引）+ 根 `importers['.']` 里 Vite 那一支能走到的包。
- 插件的构建工具除了打包脚本 `scripts/plugins/**`，还加上 sdk 的源码 `packages/sdk/src/**`（不算测试）：产物清单里的接口级别、记录登记跑的都是构建时的 sdk，它一变指纹就变；不算的话版本号不涨、plan 不构建，升接口级别时插件发不出去。代价是 sdk 每改一次每个插件都涨号、多半「不用发」（跳号）。
- 插件的发布单元（`pluginReleaseUnitOf`）带上它，`package:plugin` 算的版本号和 plan 算的一样。
- 软件的路径规则去掉 `plugins/**`。规则一改老提交重算的号会变，合回 `alpha` 时打 `major/app@1`（方案第 6.5 节第 6 条，主对话打）。

### 名字只写一处

`plugin-<id>-v<版本>`、`<id>-<版本>.oaplugin`、`<id>-<版本>.plugin.json` 都挪进 `scripts/release/release-tags.ts`，K2 的 `entry-draft.ts`、`packaging.ts` 改成引它。从 tag 拆回 id 和版本按最后一个「`-v` 加数字」切（设计第 9.2 节第 1 条）。

### 撤回和保留

- `withdrawal.ts` 认 `app-v` 和 `plugin-` 两种 tag，记号、改标题都同软件。
- 重算总清单：软件的撤回记号照旧核「指向已发布的软件 release」；插件的撤回记号写进 `withdrawn.plugins.<id>`（按版本排），不要求 release 还在：保留 10 条会删掉旧的 release，记号留着，装着那一版的人照样要看到「已撤回」。
- 保留：`publishIndex` 发完、自检过了以后，除了总清单只留 10 条，每个插件的已发布 release 按版本号只留最高的 10 条（撤回的也算一条）。

## 已定的默认

| 默认                                                                      | 理由                                                                                                     |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 没有起点标签 `major/<id>@<n>` 的插件不发                                  | 跟软件一样，「第一次发布前打起点标签」；现有插件不加名单也不会被误发，打标签就是开关                     |
| 上一次发布的指纹取版本最高的那条已发布 release 的产物清单附件，撤回的也算 | 撤回以后总清单回到更旧的一版；跟它比，「改回去」的提交会报「不用发」，装着撤回那一版的人就一直等不到新版 |
| 只改注释时版本号照样涨、只是不发，下一次真改动跳过这个号                  | 版本号只看 Git 历史（同一个提交在哪算都一样），路径规则判不出改的是不是注释；跳号不影响比大小            |
| plan 判 `build` 只看版本号是不是新的；版本号没变就不构建                  | 路径和锁文件规则命中才涨号；版本号没变就不可能撞上已经发过的 tag                                         |
| 构建、签名、发布插件都跑在 ubuntu                                         | 插件包是纯 JS，打出来的字节跟机器无关；macOS 机器只留给软件                                              |
| release 标题写 `<插件 id> <版本>`，正文列变更                             | 标题给在 GitHub 页面上看的人认得出是哪个插件                                                             |
| 插件的作业失败了，index 照样跑（软件那边没失败的话）                      | 一审 M4：插件挂了不能挡住软件的总清单；总清单从已发布的 release 整份重算，插件发到一半也算不错           |

## 跟方案、设计的出入（都经主对话 2026-12-11 同意）

1. **plan 不跑插件代码**：方案写「plan 调 `pnpm package:plugin --previous`」，`plan.json` 里每个插件带 `fingerprint`、结论是 `publish` / `nothing`。跟「一个插件一个构建作业」那条同一个理由，改成 plan 只定 `build` / `nothing`，指纹和「不用发」在每个插件自己的构建作业里出；总清单要不要重算，在 plan 的 `rebuild` 之外加「这次发了插件」（`publish-plugins` 的输出）。
2. **上一次的指纹从 release 取，不从总清单取**（设计第 9.2 节第 6 条写从总清单取）：理由见上表第二行；而且 K16 之前总清单里还没有插件条目。
3. **插件的撤回记录在这份写进 `withdrawn.plugins`**：方案把验收 30 整条记在 K16。撤回记号认了插件的 tag 以后，重算时总要处理它（不处理就会被当成「指向的不是已发布的软件 release」报错），写进去跟跳过一样多的代码，所以在这里做；插件条目回到前一版归 K16。
4. **插件构建工具规则加 sdk**：设计第 8.5 节只写了打包脚本、Rolldown、Vite 配置。理由见「版本号」一节。
5. **发布前另核签名**：写的时候测出 K2 的 `selfCheckPackage` 给了公钥也会放过「官方 id、没签名」的包（自查没有总清单条目，身份那关的 `impostor`、`system-not-trusted` 它故意放过），发布前只靠它，没签名的包能发出去。发布前另用 `isSignedBy` 核「确实签了、签的是软件认的那把钥匙」；`selfCheckPackage` 改成连 `plugin.sig` 的字节一起回。
6. **打包那一步关进没有网络的容器**（一审 M2(c)，主对话定）：方案只写了「一个插件一个构建作业」。理由见「设计」的「插件代码碰得到什么」。
7. **构建提交按前 8 位全等核**（一审 M3）：产物清单的 `build.commit` 是任意字符串，原来按前缀核，空串也能过。短提交号的长度只在 `versions.ts` 的 `shortCommitOf` 一处。
8. **`release-signing.ts` 导出对任意字节核签名的函数**：K4（0239）已经导出了 `signatureOf`、`isSignedBy`，这份不用再做。

## 以后

- K16 之前总清单里还没有插件条目：只发了插件、总清单内容不变时，要是 index 那一步失败，重跑时 plan 判总清单 `keep`，「每个插件留 10 条」要等下一次发插件才清。K16 把插件条目加进总清单以后，发了插件总清单就不是最新的，这条自然没有。
- dry-run 时只有插件要发，总清单不重算（要把待发布的插件当已发布的一起算，归 K16）。
- 起点标签 `major/<插件 id>@<n>` 是对外动作，合回 alpha 时由主对话问维护者再打。
- 软件的路径规则去掉了 `plugins/**`，是因为 K3 以后插件不编进安装包。以后有插件跟着安装包走（第四版 with-app 的引擎、预装包），那些路径要加回 `APP_RELEASE_UNIT`，同时打新的大版本（主对话记进实现方案第四版的提醒）。
- 容器、`--ignore-scripts` 在真 GitHub 上的行为只能 dry-run 时验，列进了 `docs/releasing.md` 的演练清单。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1       | `scripts/release/release-plan.test.ts`「plan」：软件 `publish` / `nothing`、总清单 `rebuild` / `keep` 各一条（原来 `refresh-index`、`nothing` 那两条改成新形状）；`plugin-plan.test.ts`：插件 `build`（没发过、改到了）、`nothing`、没起点标签不在 plan 里、版本比已发布的小、附件不齐、id 写法不对各一条；`plan.json` 读回、格式不对失败                                                                                                                                                                                                                                                                                                                                                                                  |
| B2       | `plugin-plan.test.ts`「没打起点标签的插件不在 plan 里」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| B3       | `lockfile-footprint.test.ts`：直接依赖、间接依赖、vite 换版本涨号；别的插件的依赖、根上别的工具、只重排版不涨；第一次加进锁文件也涨；`plugin-units.test.ts` 钉住插件单元的锁文件规则                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| B4       | `plugin-release.test.ts`「两个 demo 的 v1」（真源码构建出包）、「只改了注释…不用发」（验收 29）；`publish-beta.test.ts`「插件代码只在 build-plugin 里跑」「一个插件一个 job」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B5       | `plugin-release.test.ts`「签名、发布前核包」：版本不是 plan 的、构建结果换了插件都拒；`publish-beta.test.ts`「签名 job 只下自己那个插件的构建产物，先核后签」「清单私钥只给签插件包、签总清单那两步」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B6       | `plugin-release.test.ts`：预发布、不设 latest、目标提交是 alpha 提交、附件是包和产物清单、先建草稿再传再发；没签名、签错钥匙都拒（这一条测出过漏洞：自查对官方 id 没签名的包放行，发布前改成另核签名）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| B7       | `index-release.test.ts`「每个插件只留版本最高的 10 条 release」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| B8       | `plugin-release.test.ts`「撤回插件的 tag」；`release-index.test.ts`「插件的撤回记号按插件 id 记进 withdrawn.plugins」；`release-tags.test.ts` 插件 tag 拆回 id 和版本                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B9       | `versions.test.ts`「钉住当前这一份」改了；`plugins/engine/src/host/index.ts` 不再算软件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| B10      | `scripts/release/sign-index.ts` 改用 `takeEnvironment`（读代码核）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| B11      | `plugin-release.test.ts` 四条，临时仓库在带中文和空格的目录里                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| B13      | `plugin-directory.test.ts`、`packaging.test.ts`「package.json 带 scripts：拒」；`publish-beta.test.ts`「只有 macOS 的 build 装依赖时跑安装脚本」「plan.json、软件的打包结果按 job 输出带的 sha256 核过才用」「index：…插件的 job 只等跑完」「容器：…」「容器的挂载」「容器写出来的先核再传」；`plugin-release.test.ts`「包里的构建提交不是合进来的 alpha 提交」、产物目录多文件和符号链接都拒。本机 colima 上照工作流原样跑容器：两个 demo 容器里（linux）打的包跟宿主上（macOS）直接打的字节一样，容器里 `fetch` 连不上网（EAI_AGAIN），宿主的环境变量带不进去，仓库写不进；全新检出 `--ignore-scripts` 加 `build:vendor` 以后各步的脚本都起得来、两组单测全过（日志 /tmp/k12/container-build.log、ignore-scripts-*.log） |
| B12      | `scripts/release/`、`scripts/plugins/` 全部 272 条过。软件那一半改了的测试只有读 `plan.json` 新形状的写法（`release-plan.test.ts`、`app-release.test.ts`）、工作流结构（`publish-beta.test.ts` 加了插件的 job）、和「插件的撤回记号不再报错」（`release-index.test.ts` 原来断言它报错，换成一个既不是软件也不是插件的 tag）                                                                                                                                                                                                                                                                                                                                                                                                |
