# agent对话树（`openatelier.agent-tree`）

画布上的 agent对话树：按项目列出这棵树里的对话和不带目录的对话，新建、打开、改名、置顶、标为已读、分叉、归档和恢复、搜索、批量选择。点一个对话发出打开场景 `AGENT_SCENE`（`sdk`），由接这个场景的组件（自带的是 `openatelier.chat` 的 agent对话框）打开；不认识 agent对话框。

- 前端半 `src/client/`：模型在 `models/`（`tree.ts` 是 agent对话树的模型，五档状态在 `conversation-state.ts`），视图在 `views/`，文案在 `i18n/tree-messages.ts`。
- 端到端在 `tests/e2e/conversation-tree/`（跟 agent对话框一起摆场景）。
- 对话行首用这个对话的 CLI 自己的图标（Claude、Codex，品牌原色，在 `views/cli-icons.tsx`），别的是通用的机器人。图标带读屏名字和悬停提示（CLI 的名字）。这两个图形的路径取自 LobeHub 图标库（MIT），是 Anthropic、OpenAI 的商标，只用来标识对话用的是哪个 CLI，不代表它们认可或赞助；出处、许可全文和商标说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

需求文档：[0027 浏览和新建](../../docs/specs/0027-conversation-tree.md)、[0043 改名、归档和恢复](../../docs/specs/0043-conversation-tree-archive.md)、[0085 悬停按钮和右键菜单](../../docs/specs/0085-tree-row-actions.md)、[0088 批量选择和归档](../../docs/specs/0088-tree-select.md)、[0119 从对话插件拆出来](../../docs/specs/0119-split-chat-plugins.md)、[0134 每个 CLI 自己的图标](../../docs/specs/0134-agent-tree-cli-icons.md)。
