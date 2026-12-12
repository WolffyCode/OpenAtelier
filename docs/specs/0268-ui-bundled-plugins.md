# 0268 界面框架插件化：安装包带插件包

> **状态：** 进行中
> **分支：** `feat/ui-bundled-plugins`

## 背景

画布、侧边栏、设置以后是界面系统插件（0265）。插件不编进安装包（0242），新装的机器、断网的机器第一次打开时插件仓是空的，界面系统插件只能从市场装。所以安装包要带一份签了名的插件包（下面叫「种子」）：第一次启动从它装；以后每个系统插件退的「现在用的 → 上一个 → 自带的」，最后那一步「自带的」也是它。

这一份做完，**种子清单是空的**（还没有插件带 `uiRole`），正式包照旧。之后每把一块界面搬成插件、合进 `alpha`，流水线就把 `plugins/` 下带 `uiRole` 的系统插件自动带进安装包，不手写名单。

## 用户场景

1. 新装的机器第一次打开：断网也能起来，画布、侧边栏、设置都在（三个界面系统插件合进来以后）。
2. 软件升级以后第一次打开：新软件带来的插件比现在用的新，就换上，原来用的变「上一个」，顶上提示一条。
3. 现在用的插件跟新软件不兼容了：换上新软件自带的，提示。
4. 系统插件新版本打不开，也没有「上一个」（或者上一个就是自带的那版）：换回软件自带的。
5. 用户在「界面插件」页点「装回软件自带的」，或者在安全模式页点「从安装包重新装」：断网也能装回。
6. 撤回唯一一个接口级别够新的软件版本：会让系统插件掉出总清单，撤回被拒绝，写清原因。

## 验收标准

- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [ ] 安装包 `Contents/Resources/app/plugins/` 里有 `seeds.json`、`seeds.sig` 和各插件包；`seeds.json` 写软件版本，每个插件写 `id`、`version`、`kind: system` 和包文件的 `name`、`size`、`sha256`、`fingerprint`。角色不写进 `seeds.json`，只从产物清单的 `uiRole` 读。（打包测试）
- [ ] 新装第一次打开（V27）：种子从安装包装上（`origin: bundled`、记下自带的那一版），不出确认卡，断网也行；`seeds.sig` 不对一个都不装、记原因；坏一个包只跳过它；装到一半强杀，下次启动补上；总清单里没有它们时，种子装上的照常在，不被「移除没列的系统插件」删掉，不来回删装。
- [ ] 软件升级以后第一次打开（V28）：业务机制第 6.4 节表里跟系统插件有关的每一行（见「设计 › 客户端换了」）。
- [ ] 系统插件打不开：先退上一个；没有上一个、或者上一个跟自带的同版本，换回软件自带的（版本组 `step` 2）；自带的也打不开：记下来，只缺它。
- [ ] 「装回软件自带的」（V29）：host 侧的操作和确认卡，断网也能装回。
- [ ] 流水线（V30）：只改插件时软件不发；改软件时安装包带这次签好的插件包，没改的（或者构建以后「不用发」的）取总清单里没撤回、接口兼容的最新版，不兼容就失败；`seeds.json` 记下带了哪几版；安装包里的包跟总清单同版本的 sha256 一致；没插件要发时 `build` 不被跳过；`plugins/` 下带 `uiRole` 的系统插件没有起点标签，`plan` 失败；别的插件签名失败不挡软件发版，种子插件签名失败才挡。
- [ ] 撤回软件版本时先核：撤回以后，每个系统插件还有没有接口级别够的软件版本（一审 S3：只有后台的也核，它不在安装包里，掉出去会被移除）；没有就拒绝撤回，写清哪几个插件会掉出总清单（0263 审核 S8）。
- [ ] 本机 ad-hoc 打的包、`--without-seeds` 打的测试包不带种子；`package-app` 两个开关都没给就报错。
- [ ] 软件退回 1.0.0-beta 再升上来（V36，方案第 2.9 节）：测试包走「新 → 回到旧 → 再升上来」；旧版照常开，插件不被删、插件仓不坏；再升上来照常，「上一个」不丢。
- [ ] 合进 `alpha` 以后软件照常能用：种子清单是空的，正式包照旧。

## 设计

### 安装包里

```text
<应用包>/Contents/Resources/app/plugins/
  seeds.json   { format: 1, app: "<软件版本>",
                 plugins: [{ id, version, kind: "system",
                             file: { name, size, sha256, fingerprint } }] }
  seeds.sig    清单钥匙对 seeds.json 原始字节的签名（跟总清单同一把、同一种签名文件）
  <file.name>  各插件包（.oaplugin），文件名就是总清单附件的名字
```

`seeds.json` 的 schema 在 `protocol`（host 读、流水线写，一份）。`file` 照总清单条目里这台主机该取的那个文件（`pluginFileOf(entry, 'darwin-arm64')`）。

### 种子交给 host

- 主进程只在打包的应用里给 host 环境变量 `OPENATELIER_SEEDS_DIRECTORY`（`packaged-layout.ts` 加 `packagedSeedsIn`）。种子目录不放进「软件更新上下文」：那一份是去哪查更新的。host 不自己从 `host.js` 的位置往上推；测试 host 要带种子时也显式给。
- 核 `seeds.sig` 用的公钥跟插件仓加载前核用的是同一把（更新上下文里的 `indexPublicKey`）。没有这把钥匙（开发版、ad-hoc 包）就不装种子，记一条日志：系统插件要「我们的签名 + 列为系统」才认，没钥匙也装不上。

### host：启动时装种子

`preparePluginStore` 的顺序（加粗的是新加的）：

1. 插件仓 `startUp`（清孤儿、重试废纸篓）；读不出就不做 2～5。
2. **读种子**：核 `seeds.sig` → 解析 `seeds.json`。签名不对、格式不对：一个都不装，记原因，这次没有种子。
3. **按种子比一遍**（见下一节「客户端换了」），要装的逐个：`unpackPluginPackage`（带 `expectedSha256`）→ 五关校验 → `place` → 记 `placed`（`origin: bundled`）。坏一个包只跳过它、记原因。一个插件「现在用的」要是种子那一版、目录又在，不再装；目录不在（退到自带的先写了记录、放目录之前崩了，或者那一刻种子读不出），照种子放回目录、记录不动（一审 M1）。装到一半强杀后下次启动补上就靠这一步。
4. 移除没列的系统插件：**在这次种子里的不移除**（按 id，不看来源）。
5. `host-starting`（崩在试用中的照第 6 条退）：放在种子之后，退到自带的那一步要用种子的记录。

**五关校验不另写一份**：`ListedPackage.entry` 收窄成它真正读的字段 `Pick<PluginEntry, 'version' | 'kind' | 'files'>`，种子交 `{ version, kind: 'system', files: { <平台>: file } }`。sha256、指纹、种类、「列为 system」都照总清单条目那样核，依据是核过签名的 `seeds.json`。

### host：客户端换了（业务机制第 6.4 节）

`installed.json` 每个插件多记一份 `bundled`：这台机器上一次见到的「自带的那一版」（版本、指纹、名字、图标）。种子比一遍时：

| 情况                                             | 怎么办                                         | 事件                        |
| ------------------------------------------------ | ---------------------------------------------- | --------------------------- |
| 没装过（第一次打开、多了一个系统插件）           | 装自带的                                       | `placed`，`origin: bundled` |
| 种子跟记下的 `bundled` 同版本                    | 什么都不做（只补没装完的）                     | —                           |
| 种子变了，自带的比现在用的新，又不是跳过的那一版 | 换上，原来用的变上一个，提示                   | `placed`，`origin: bundled` |
| 现在用的跟这个软件不兼容了（接口级别）           | 换上自带的，提示；自带的更旧时带 `isDowngrade` | `placed`，`origin: bundled` |
| 现在用的比自带的新，而且兼容                     | 不动，只记下新的 `bundled`                     | 记 `bundled`                |

- 「种子变了才比」：你点了「回到上一个版本」，被换下的是自带的那版，下次启动不会又被换回来。种子正好是跳过的那一版时也不换。
- 业务机制第 6.4 节的「官方插件被卸掉」「插件停用着」「作者插件不兼容」三行这一份碰不到：种子只有系统插件，系统插件也停用不了。
- **跟业务机制第 6.4 节一条说明不同**：那里说「上一个正好是旧客户端自带的，换了客户端就没有上一个」。种子装进了插件仓，上一个一直在，留着（V36 也要它不丢）。

### host：退到自带的

状态机（`installed-record.ts`）保持纯函数：

- 起不来（第 6 条）、加载前核不过（`damaged`）的系统插件，退的顺序都是「上一个 → 自带的」：有上一个、而且跟 `bundled` 不是同一版，就退上一个（照旧）；否则 `bundled` 跟坏的那版不同，`current` 换成 `bundled` 记录，`fallback.now` 是 `'bundled'`，坏的记成跳过的版本（第 7.2 节），回新的盘上副作用 `place-bundled`；自带的就是坏的那版，`fallback.now: 'none'`，只缺它。
- `place-bundled` 由插件仓照「启动时装种子」第 3 步那样从种子放进来；已经放过（同指纹）不算错。
- 版本组（`uiStepOf`）：插件仓的 `fallback` 记录显式记下退完以后跑的是哪一步（`step`：退到上一个是 1、退到自带的是 2；这一次没得退时照上一次退到的那一步，从没退过是 0），起不来、加载前核不过两条路同一处记，`uiStepOf` 直接读，不从版本号推（一审 S1，维护者定：「一直用的就是自带的、它坏了」是 0）。`installed.json` 格式对不上就当没有，不写迁移。

### host：装回软件自带的

- 插件服务加 `restoreBundled({ ids })`：马上回 `operationId`，出确认卡（变更是 `restore-bundled`，业务机制第 6.3 节），确认了从种子放进来、记 `placed`（`origin: bundled`；自带的比现在用的旧时带 `isDowngrade`）。不下载，断网也能做完。只给 `seeds.json` 里有的插件；没有种子的回 `INVALID_INPUT`。
- 页面上的按钮不在这一份：「界面插件」页随 0271；安全模式页「从安装包重新装」随 0267（0267 先合，0268 接上；0268 先合，0267 接）。

### host：插件列表

`marketPluginOf` 的 `bundledVersion` 接上：这次 `seeds.json` 里有它就是那一版，没有是 `null`。页面现在不显示它，界面随 0271。

### 打包

`package-app` 必须二选一：`--seeds <目录>`（核每个包的 sha256 跟 `seeds.json` 一致、`seeds.sig` 在，再原样拷进 `Contents/Resources/app/plugins/`）或 `--without-seeds`（不放 `plugins/`）。两个都没给、两个都给了都报错，免得正式包漏带种子也照样打出来。打包只拷字节，不跑插件代码，也碰不到清单私钥。

### 流水线

作业的依赖（新加的是 `seeds`，`build` 改了 `needs` 和 `if`）：

```text
plan ──┬────────────────────────────────────────────┬─────────────┐
       │                                            │             │
       ├─ build-plugin（矩阵）── sign-plugin（矩阵）─┤             │
       │                              │             │             │
       │                              └── publish-plugins         │
       │                                                          │
       └────────────────── seeds（needs: plan, sign-plugin）──── build ── publish
```

`index` 的 `needs`、`if` 不变：`seeds` 挂了，`build` 跟着不跑（`skipped`），`index` 照今天「软件没打包」那样只按已发布的重算。

- **`plan`**：`plan.json` 多一项 `seeds`：`plugins/` 下产物清单带 `uiRole` 的系统插件 id。带 `uiRole` 的没有起点标签，`plan` 失败。种子用哪一版不在 `plan` 定：`plan` 判了 `build` 的插件，构建以后可能因为指纹没变「不用发」。
- **`seeds`**（新，ubuntu）：
  - `needs: [plan, sign-plugin]`，`if: ${{ !cancelled() && needs.plan.result == 'success' && needs.plan.outputs.app-decision == 'publish' }}`。没插件要发时 `build-plugin` 被跳过、`sign-plugin` 跟着跳过（结果是 `skipped`），`!cancelled()` 让它照样跑。
  - 进 `publish` 环境，只挂 `OA_INDEX_SIGNING_KEY`；`--ignore-scripts` 装依赖；`GH_TOKEN` 只读。
  - 每个种子：这次签了包（`signed-plugin-<id>` 里有包）就用它；「不用发」或者这次不构建，取总清单里没撤回的最新版（`readPublishedPlugins`），下载、按 GitHub 附件的 `digest` 核 sha256；再核它的接口级别落在这版软件的范围里，不兼容就失败，不悄悄退到更旧的。`plan` 判了 `build`、却没有它的签名产物（签名作业挂了），失败。
  - 写 `seeds.json`、签成 `seeds.sig`，跟包一起传成产物 `seeds`。
- **`build`**：`needs: [plan, seeds]`，`if: ${{ !cancelled() && needs.plan.result == 'success' && needs.seeds.result == 'success' && needs.plan.outputs.app-decision == 'publish' }}`（不加 `!cancelled()`，上游有跳过的就会把它一起跳过；加了就把每个直接上游的结果写全）。下载 `seeds` 产物，`package:app --seeds <目录>`。别的插件签名失败只挡那个插件，不挡软件；种子插件签名失败才挡。
- **`publish`**（开工后跟维护者定、一审 S4）：`needs: [plan, build, publish-plugins]`，`if` 是 `!cancelled() && needs.plan.result == 'success' && needs.build.result == 'success' && contains(fromJSON('["success", "skipped"]'), needs.publish-plugins.result) && needs.plan.outputs.is-publishing == 'true'`。`build` 的上游有跳过的（没插件要发时 `sign-plugin`），不写 `!cancelled()` 它会被一起跳过，软件就发不出去；写了就得把每个直接上游的结果写全，`build` 失败、被跳过时不发半成品。等插件发完：种子可能是这次签的那一版，插件没发出去就不发软件，免得安装包里的版本不在任何 release 里。别的插件签名挂了时发插件那一步整个跳过（插件一个都不发），这时种子要是这次签的，`seeds` 就失败（它拿 `needs.sign-plugin.result` 判），`build` 不跑。
- `publish-beta.test.ts` 照 GitHub 的规则判这几个 `if:`（一审 S2：没写状态函数的等于前面加了 `success()`，直接上游有一个不是 success 就不跑），核「上游失败、跳过时谁跑谁不跑」，并核写了 `!cancelled()` 的 job 把直接上游都写进了条件（`seeds` 等 `sign-plugin`、`index` 等插件那几个 job 是有意只等跑完）。
- `publish-beta.test.ts` 钉着结构，一起改。

### 撤回

`withdrawRelease`（`scripts/release/withdrawal.ts`）撤软件版本、打记号之前多核一步：拿全部没撤回的软件版本去掉这一版，用 `pluginEntriesOf` 重算插件条目，跟不去掉时比；系统插件（`kind: system`，一审 S3：只有后台的也算，它不在安装包里，掉出去会被「移除总清单里没有的系统插件」删掉）有掉出去的，拒绝撤回，写清是哪几个、为什么（没有哪个没撤回的软件版本接口级别够）。撤插件版本、撤回的撤回不核。`withdraw.yml` 不用改。

### V36：退回 1.0.0-beta 再升上来

- 测试包：`cachedBetaPackage` 改成按 `{ version, commit }` 取，多缓存一份 1.0.0-beta（`21c94fcc`，tag `app-v1.0.0-beta`）。新包用这份缓存的钥匙签，种子也用它签（旧包认的是自己 `app.json` 里那把）。第一次打要几分钟。
- 三步共用一个数据目录，无头：带种子的新包起来、装上种子 → 1.0.0-beta 起来 → 新包再起来。
- 读 1.0.0-beta 的代码看到的（〔一手〕`21c94fcc`）：
  - 产物清单是 `looseObject`，认得带 `uiRole` 的插件。
  - `installed.json` 用的是 `z.object`，写回去时会把新加的 `bundled` 字段丢掉；再升回来，种子按「记下的 `bundled` 没有」重比一遍，结果一样。
  - 碰到 `fallback.now: 'bundled'`，它把 `installed.json` 当成读不出：这次不登记插件仓里的插件，也不写回去。插件仓不坏，只是旧版那次用不到插件仓里的插件。
  - 旧版有能用的总清单时，会移除不在总清单里的系统插件（它不认种子）。种子都是发过的插件，正常都在总清单里；测试 host 没有总清单，测不到这一条。

### 开工前定的五条（维护者 2026-12-12 定）

下面五条是开工前读代码以后定的，跟原来的方案不一样。

1. **界面入口归哪一份**：「装回软件自带的」的按钮在「界面插件」页（随 0271），「从安装包重新装」在安全模式页（随 0267）。0268 只做 host 侧的操作、协议、确认卡和测试；安全模式页的按钮谁后合谁接。
2. **「自带的」那一步怎么走**：照《系统插件与自定义插件划分》第 6.2 节退「现在用的 → 上一个 → 自带的」；没有上一个、或者上一个跟自带的同版本，直接换自带的。原来的状态机只退到上一个，这一份补上自带的那一步。
3. **种子的位置怎么交给 host**：环境变量 `OPENATELIER_SEEDS_DIRECTORY`，主进程只在打包的应用里给。
4. **签 `seeds.json` 放在哪个作业**：原方案在 `build` 里签。可 `build` 要装带安装脚本的依赖（Electron 要），还拿着 Mac 签名证书，清单私钥不该放进去。改成另起 ubuntu 上的 `seeds` 作业；`build` 只拷字节。
5. **空壳版开关**：`package-app` 在 `--seeds <目录>` 和 `--without-seeds` 里二选一，都没给就报错。

### 开工时核定的五条（维护者 2026-12-12 定）

1. 五关校验复用：`ListedPackage.entry` 收窄，种子交最小条目；`seeds.json` 多写 `fingerprint`、`size`，不写角色。
2. 「客户端换了」用 `installed.json` 每个插件记的 `bundled` 来认，种子变了才比；种子是跳过的那一版不换；上一个留着。
3. 退到自带的：状态机纯函数，`fallback.now` 加 `'bundled'`，新盘上副作用 `place-bundled`，`step` 2。
4. 种子用哪一版由 `seeds` 作业定，`plan` 只记 id；`seeds`、`build` 的依赖照上面的图。
5. V36 用新缓存的 1.0.0-beta 测试包；旧版的几处行为照上面写。

### 考虑过、没选的

- **种子在 `plan` 里定版本**：定不准，构建以后才知道指纹变没变。
- **`build` 等 `sign-plugin` 不失败**（`needs.sign-plugin.result != 'failure'`）：别的插件签名挂了也会挡住软件发版。改成 `seeds` 作业只看种子插件。
- **种子没钥匙也照装**：系统插件的身份规则要我们的签名，没钥匙就核不过，不为它开口子。

### 留给后面的

| 什么                                                                                            | 哪一份                  |
| ----------------------------------------------------------------------------------------------- | ----------------------- |
| 「界面插件」页上「装回软件自带的」的按钮和样子                                                  | 0271                    |
| 「起不来，已经换回…」的提示按 `now` 分开写（换回上一个 / 软件自带的），现在一律写「上一个版本」 | 0271                    |
| 安全模式页「从安装包重新装」的按钮                                                              | 0267 和 0268 谁后合谁接 |
| 真 beta 上 1.0.0-beta 自动更新上来有画布（V31）                                                 | 收尾                    |

## 验收记录

基点 `alpha` `b22aa36b`。

| 验收标准                        | 怎么验的                                                                                                                                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 现有单测、端到端原样过          | `check:quick` 全过；单测 3127 → 3173 条，没有新的 `skip`、`fixme`；端到端 `tests/e2e/settings`、`tests/e2e/plugins` 43 条全过；Mac 客户端 `test:desktop` 28 条全过                                                                                                                                              |
| 安装包里有种子                  | `scripts/release/app-seeds.test.ts`（拷之前核、只拷列的、打包检查照 host 的核法读）；`test:bundled-seeds` 打包检查那一条                                                                                                                                                                                        |
| 新装第一次打开（V27）           | `seeds/seed-store.test.ts`（装上、签名不对一个不装、坏一个只跳过、下次补上）；`market/remove-delisted.test.ts`（带着的不移除）；`test:bundled-seeds` 第一步（查更新的地址连不上，等于断网）                                                                                                                     |
| 软件升级以后第一次打开（V28）   | `seeds/seed-store.test.ts` 的 `seedActionOf` 表和三条整段（更新换上、更新而兼容只记下、不兼容换上记跳过）                                                                                                                                                                                                       |
| 打不开时退到自带的              | `store/installed-record.test.ts`「自带的那一版」一组；`ui-groups.test.ts`（`step` 2）；`seeds/seed-store.test.ts`（从种子放回来、核得过；没有那一版只记警告）                                                                                                                                                   |
| 「装回软件自带的」（V29）       | `seeds/restore-bundled.test.ts`（出卡「装回」、确认后换上记跳过、不下载）；`workbench` 的 `plugin-confirm.test.ts`（按钮字）                                                                                                                                                                                    |
| 流水线（V30）                   | `plugin-plan.test.ts`（种子 id、没起点标签失败）；`plugin-release.test.ts`「安装包带的插件包」（签了的用这次的、「不用发」取已发布的、一字节不差、签名产物缺了失败）；`publish-beta.test.ts`（作业、条件、上游失败谁不跑）                                                                                      |
| 撤回前核                        | `withdrawal.test.ts`「撤软件的一版之前核」；`plugin-entries.test.ts`（掉出总清单的算法）                                                                                                                                                                                                                        |
| 空壳版                          | `app-seeds.test.ts`（`--without-seeds` 没有 `plugins/`）；`package-app` 两个都没给报错（`seedsOptionOf`）                                                                                                                                                                                                       |
| 退回 1.0.0-beta 再升上来（V36） | `pnpm test:bundled-seeds` 一趟全过：新包装上种子 → 放进 0.2.0 → 1.0.0-beta 照常开，等它的 host 读过插件仓（日志里「加载前没核过」那一条，原因是 `api-too-new`）再停，两版都在、记录没变（验的是旧版打得开、碰到新格式不坏、只当不兼容，一审 S5） → 再升上来跑 0.2.0、上一个在、自带的记着、没有 `trash-pending` |
| 合进 `alpha` 以后软件照常能用   | 种子清单是空的时 `seeds` 作业写空清单；合并门槛和合并后检查                                                                                                                                                                                                                                                     |
