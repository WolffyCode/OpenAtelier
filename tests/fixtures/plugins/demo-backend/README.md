# 示例插件：demo-backend

带前后两半的第三方示例（需求 0107、0112）。后台用 `ctx.remote.provide` 提供 `alice.demo-backend/counter`：`increment` 加一，`count` 话题推计数。计数的保存方式由后台决定，前端恢复后重新取话题开场。契约在 `src/shared/`，级别只写在 `plugin.json` 的 `contract`。

前端按测试构建清单加载，登记同名组件；打开参数为 `{ hostId }`，每张卡指定一台 host。模型的 `increment` 调后台，显示计数始终来自话题；销毁时撤掉连接监听和话题。卡片用 `pluginLinkOf` 区分没安装、没运行和契约不匹配，文字走中英文字典。阻止请求和等待订阅由连接层统一执行。

- `apps/host/src/testing/plugin-lab-host.ts`：后台装卸、服务归属的契约测试。
- `apps/host/src/testing/plugin-link-host.ts`：假对话与示例后台组合的独立测试入口；测试可覆盖契约级别或不装示例后台。
- `tests/e2e/plugin-link/halves-link.spec.ts`：双 host 隔离、停用与恢复、契约不匹配和未安装。
