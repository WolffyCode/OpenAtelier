# agent对话框（`openatelier.chat`）

agent对话框：新对话和已有对话是同一张卡。看回复（条目怎么画由渲染器插件登记）、发消息和附件、@ 文件和 / 命令、批准和拒绝请求、排队、撤回、分叉、子 agent、改模型和强度。接打开场景 `AGENT_SCENE`（`sdk`），按 `{ hostId, agentId }` 认对话（新页签宫格里加的 params 是 `{}`，开一份新草稿）；卡自己记着显示的是哪个对话，存在页签自己的那份里：没发的草稿刷新后在原来那台 host、那个目录上重开一份，发出第一条后记上是哪个对话；输入区自带的选模型、选模式控件也登记在这里。

- 前端半 `src/client/`：模型在 `models/`（`chat.ts` 是 agent对话框的模型），视图在 `views/`，输入区控件在 `controls/`，文案在 `i18n/chat-messages.ts`。
- 端到端在 `e2e/`（起真引擎）。

需求文档：[0038 新对话和 agent对话框](../../docs/specs/0038-chat-card.md)、[0040 agent对话框的操作](../../docs/specs/0040-chat-card-actions.md)、[0049](../../docs/specs/0049-chat-draft-look.md)、[0053](../../docs/specs/0053-chat-talk-look.md)、[0054](../../docs/specs/0054-chat-content-views.md) 的样子、[0058 撤回和回合统计](../../docs/specs/0058-chat-turn-tools.md)、[0061 @ 文件和 / 命令](../../docs/specs/0061-chat-mentions.md)、[0062 子 agent](../../docs/specs/0062-chat-subagents.md)、[0063 分叉](../../docs/specs/0063-chat-fork.md)、[0065 附件](../../docs/specs/0065-chat-attachments.md)、[0119 从对话插件拆出来](../../docs/specs/0119-split-chat-plugins.md)、[0124 按插件标准做一遍](../../docs/specs/0124-chat-standard.md)、[0127 从新页签宫格单独添加](../../docs/specs/0127-chat-box-from-grid.md)、[0136 没发的新对话刷新不坏、对话不在了的样子](../../docs/specs/0136-chat-box-drafts.md)、[0155 卡窄时先截次要的、拖选不带按钮上的字](../../docs/specs/0155-chat-box-narrow.md)。
