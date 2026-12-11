# OpenAtelier 开发规范

`AGENTS.md` 是指向本文件的软链接，只改 `CLAUDE.md`。本文件写给每一个改这个仓库的人和 AI agent：先列硬规则，再告诉你细节去哪找。细节只在各自的文档里写一次，这里不重复。

OpenAtelier 是一个「AI + 编辑器」应用：整个界面是一张卡片画布，卡片都由插件提供。每台电脑跑一个后台服务（host），Mac 客户端、浏览器页面等入口通过我们自己的协议连它。

## 开工前读

| 文档                                         | 讲什么                                                     |
| -------------------------------------------- | ---------------------------------------------------------- |
| [docs/development.md](docs/development.md)   | 从写需求到合回 alpha 的流程、分支、提交、Git 钩子          |
| [docs/code-style.md](docs/code-style.md)     | 编程规范；每条都标了是由工具强制，还是靠合并前自查         |
| [docs/testing.md](docs/testing.md)           | 测试通道、测试写在哪、怎么跑、测试纪律                     |
| [docs/architecture.md](docs/architecture.md) | 目录、每个包管什么、类型检查面、依赖方向                   |
| [docs/plugins.md](docs/plugins.md)           | 插件规范：一个插件怎么写、能注册到哪些位置、怎么加新的位置 |
| [docs/specs/](docs/specs/README.md)          | 需求文档：每个需求的场景、验收标准、设计和验收记录         |

## 硬规则

1. **公开仓库。** 不提交密钥、个人信息、公司内部资料、本机绝对路径。
2. **新功能先写需求文档，维护者确认后才开工。** 需求写在 `docs/specs/`；分支名写成 `<类型>/<简述>`，从最新的 `alpha` 拉出来，一个需求一个 worktree。修缺陷不写需求文档，但要在提交信息里说清楚，并补一个会复现缺陷的测试。
3. **本地检查和验收都过了、`pnpm check:quick` 过了，交给攒批一起合回 `alpha`**（`pnpm merge:batch`，[合回 alpha](docs/development.md#合回-alpha)）；只有一份等着合、或者急修时，自己用 `git merge --no-ff` 合，合并时钩子会在合并结果上再跑一遍。不直接在 `alpha`、`beta`、`release` 和集成分支 `next/*` 上提交；合到 `beta`、`release` 只在维护者说了之后。
4. **改在根上。** 写错了就在原处改对、删掉旧写法，不另外叠一层兼容、映射或补丁。
5. **跨包只用包名导入，并按依赖方向来**（[docs/architecture.md](docs/architecture.md#依赖方向)）。插件只能依赖 `@openatelier/sdk`、`@openatelier/ui`、`@openatelier/testkit`；内部引擎的包只能出现在 `plugins/engine`。
6. **内部引擎的名字只许出现在 `plugins/engine` 里**（引入它的包、启动它要设的环境变量）。别的代码、配置、界面文案、日志、对外接口、文档一律不写，文档里说「内部引擎」；`pnpm check` 里的引擎名门禁会拦（[code-style.md](docs/code-style.md#名字)）。
7. **并发开发的分支只改自己的目录，不加依赖。** 要改协议或公共包，走[协议变更](docs/development.md#协议变更)。
8. **测试不碰真实的用户数据。** 数据目录一律用临时的 `OPENATELIER_HOME`。
9. **不绕过门禁。** 不用 `--no-verify`，不加 lint 豁免注释来让检查通过。规则确实不适用时，在需求文档里说明，然后改规则本身。
10. **功能组件都做成插件，用同一套规范**（[docs/plugins.md](docs/plugins.md)），自带的也不例外。外壳里不写跟某个组件有关的代码；现有的位置不够用，就加一个谁都能注册的新位置。唯一的例外是设置的系统页签（现在是通用、外观、快捷键、插件）：0 个插件时设置也要打得开，暂时放在壳子里（[specs/0235](docs/specs/0235-settings-into-shell.md)）；设置改造成系统插件时撤掉这条例外，要往这一组加页签，先改这一条。
11. **界面按深色主题设计和实现。** 浅色主题暂时停用、不再维护：设计稿、修复和测试都只做深色。主题机制保留，颜色照旧走外观令牌。
12. **不兼容任何旧数据，也不做只读。** 软件还没发过版：存储、配置的格式改了不写迁移、不留读旧格式的分支；格式、版本对不上的数据当没有，从默认开始照常写。多个窗口同时开着时的编辑锁照旧只读，那是防止两边同时写，跟格式无关。
13. **不留冗余代码。** 被取代的代码、文案、测试在取代它的那一份里直接删，不用开关让新旧并存；只有浅色主题的代码保留（第 11 条）。

## 做完的标准

- 需求文档里的每条验收标准都写明了用哪个测试或怎么验的，记在文档末尾的「验收记录」里；验收截图不入库。修缺陷则是补上的测试在修之前会失败。
- `pnpm check:quick` 在分支上通过（按 [verify-change](.agents/skills/verify-change/SKILL.md) 挑出要重点看的测试）；合并门槛由攒批一起跑，合进 alpha 之后的 `pnpm check:after-merge` 一批跑一次，结果用 `pnpm check:last` 看。
- [合并前自查](docs/development.md#合并前自查)逐条过了，然后按 [merge-to-alpha](.agents/skills/merge-to-alpha/SKILL.md) 交给攒批（或自己单合）、清理。

## 常用命令

```sh
pnpm install          # 装依赖，同时装好 Git 钩子、编译 vendor/cordis
pnpm check            # 格式、lint、类型、依赖边界、没人用的代码、重复代码、本机路径、引擎名、密钥、分支约定
pnpm check:quick      # 快检：静态检查 + 单测（不带覆盖率）；要合之前在自己的分支上跑
pnpm check:merge      # 合并门槛：再加上单测和覆盖率、Chromium 端到端，按改动挑着跑（--full 强制全量）；改动碰到引擎或对话主链路时加上引擎契约测试和主链路验收
pnpm merge:batch      # 攒一批一起合：几个分支合到批次上过一遍合并门槛，挂了找出是哪份踢掉，过了快进 alpha、推送、跑合并后检查
pnpm check:after-merge # 合进 alpha 之后在 alpha 上跑：Mac 客户端
pnpm check:last       # 看最近一次合并后检查的结果
pnpm check:all        # 全部：合并门槛 + 引擎契约测试和主链路验收 + Mac 客户端；合到 beta 前跑
pnpm check:engine     # 引擎契约测试和主链路验收；--engine-version <版本> 对着 npm 上那个引擎版本跑，--engine-tarballs <目录> 对着本地打好的引擎包跑
pnpm test             # 单测：浏览器项目 + Node 项目
pnpm test:e2e         # 浏览器端到端测试（只支持 Chromium）
pnpm test:perf        # 画布帧率和文件服务的性能基准；不在上面任何一条里，合到 beta 前在机器空闲时跑
pnpm test:desktop     # Mac 客户端测试（只在 macOS 上跑）
pnpm dev:web          # 浏览器开发页面，连本机的开发 host（~/.openatelier-dev）
pnpm dev:desktop      # 构建页面后打开开发版 Mac 客户端，拉起同一个开发 host
pnpm format           # 按 Prettier 改格式
pnpm lint:fix         # 自动修能修的 lint 问题
```

带界面的跑法和完整命令见 [docs/testing.md](docs/testing.md#跑法)。

## Skills

可复用的流程放在 `.agents/skills/`，`.claude/skills` 是指向它的软链接：

- [verify-change](.agents/skills/verify-change/SKILL.md)：按改动挑检查和测试，收集验收证据。
- [merge-to-alpha](.agents/skills/merge-to-alpha/SKILL.md)：合并前的检查、`--no-ff` 合并、推送和清理。

## 改这份文件

只写所有人都要遵守的硬规则，以及去哪找细节。细节写进对应的文档；能用工具检查的规则，同时加进门禁。
