# 卸载了的插件

维护者 2026-12-11 定：组件插件的代码不删除，只卸载（需求 0253）。插件机制做完以后，每个插件都要按新实现重做一遍；这里的代码留作重做时的参考。

- **不维护**：不改、不修，也不保证能编过、测试能跑——它们写的是第 1 版的插件接口，用到的 testkit 帮手有些已经删了。
- **不参与任何检查**：不在 pnpm 工作区里，类型检查、lint、格式、没人用的代码、重复代码、单测、端到端、插件合规、引擎名都不查这个目录，开发 host 不会把它当仓库插件构建，打包也不带。按改动挑测试时改了这里什么都不跑。只有密钥和本机路径两项照查：仓库是公开的，防泄露。
- **重做某个插件时从这里取**：照第 2 版写进 `plugins/<名字>/`，测试照现在的写法放回原位；取完了把这里对应的目录删掉。

## 里面有什么

内容跟卸载前（集成分支 `next/plugin-skeleton` 的 0135a956）逐字一样，挪过来时 git 认得出是改名，`git log --follow` 能追到原来的历史。

| 目录                  | 原来在哪                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `agent-tree/`         | `plugins/agent-tree/`：agent对话树                                                                    |
| `chat/`               | `plugins/chat/`：agent对话框（含它自己的端到端 `e2e/`）                                               |
| `chat-renderers/`     | `plugins/chat-renderers/`：对话内容显示                                                               |
| `engine/`             | `plugins/engine/`：内部引擎（含引擎契约测试 `contract/`）                                             |
| `file-picker/`        | `plugins/file-picker/`：文件选择器                                                                    |
| `files/`              | `plugins/files/`：目录树                                                                              |
| `related-tests/<原路径>` | 插件目录外的测试，按原来的仓库路径放，见下 |
| `related-tests/tests/fixtures/plugins/test-settings/` | `tests/fixtures/plugins/test-settings/`：设置夹具（需求 0252 卸载，内容跟 2e28ec58 逐字一样） |

`related-tests/` 里有两类：

- 只因这几个插件存在的：`tests/chain`（对话主链路验收）、`tests/e2e` 下的 `conversation-tree`、`chat-appearance`、`file-picker`、`file-tree`、`settings/settings-agent-tree.spec.ts`，`apps/web/src` 下用文件选择器的 `file-picker.test.tsx`、`settings-file-picker.test.tsx`、`test-hook-file-picker.test.ts`。重做对应插件时参考。
- 设置页签的旧测试，测的是公共功能，由插件机制的后续几份按新写法重写，这里留作参考：
  - `tests/e2e/settings/plugin-settings-tabs.spec.ts`（插件登记的设置页签）：K6 不重写（需求 0252 出入第 1 条），等设置的扩展机制定了再写。它用的设置夹具 `tests/fixtures/plugins/test-settings`，和 `apps/web/src/test-hook-test-settings.test.ts`（原在 `test-hook.test.ts` 里设置夹具的那一半）一起放在这里。
  - `apps/web/src/settings-plugins-tab.test.tsx`、`tests/e2e/settings/plugins-tab.spec.ts`、`tests/e2e/settings/plugins-host.ts`（设置的「插件」页签）：K11 重写。
