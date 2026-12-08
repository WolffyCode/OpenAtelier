# 示例插件：demo-backend

带前后两半的第三方示例（需求 0107、0112、0113）。后台用 `ctx.remote.provide` 提供 `alice.demo-backend/counter`：`increment` 加一，`count` 话题推计数。计数的保存方式由后台决定，前端恢复后重新取话题开场。契约在 `src/shared/`，级别只写在 `plugin.json` 的 `contract`。

计数记在插件状态里（需求 0110）：`src/shared/index.ts` 导出的 `states` 里声明了一份 `count`，后台半用 `ctx.state` 读写它，所以插件停用再启用、host 重启，数都还在；文件在 host 数据目录的 `state/alice.demo-backend/count.json`。

前端按测试构建清单加载，登记同名组件；打开参数为 `{ hostId }`，每张卡指定一台 host。模型的 `increment` 调后台，显示计数始终来自话题；销毁时撤掉连接监听和话题。卡片用 `pluginLinkOf` 区分没安装、没运行和契约不匹配，文字走中英文字典。阻止请求和等待订阅由连接层统一执行。

- `apps/host/src/testing/plugin-lab-host.ts`：后台装卸、服务归属、状态存取的契约测试（停用后服务撤掉，启用后计数读回上次的）。
- `apps/host/src/testing/plugin-link-host.ts`：假对话与示例后台组合的独立测试入口；测试可覆盖契约级别或不装示例后台。
- `tests/e2e/plugin-link/halves-link.spec.ts`：双 host 隔离、停用与恢复、契约不匹配和未安装。

计数卡的「拷贝计数」调用模型命令 `copyCount`，经 `ctx.clipboard.writeText` 写当前显示的文字；命令风险是 `read`，只读窗口也能拷贝。平台失败保存为 `ClipboardErrorCode`，视图显示对应文案；编程错误继续抛出。插件入口 `inject` 声明 `clipboard`，模型单测用 testkit 的 `createRecordingClipboard` 记录尝试并模拟三种失败。

- `src/client/models/counter.test.ts`：拷贝内容、失败恢复、没有计数、普通异常传播。
- `tests/e2e/platform-clipboard.spec.ts`：真实可信点击的任务、两个反例、只读窗口与平台失败；Chromium 授权读回，WebKit 验真实写入完成。
- `tests/desktop/manual/clipboard.spec.ts`：显式手动的 Mac 系统剪贴板验收，先写唯一哨兵再点拷贝；会覆盖系统剪贴板，不进入自动检查。运行方式与原因见 `docs/testing.md` 的「手动系统剪贴板验收」。
