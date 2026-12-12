# 对话内容显示（`openatelier.chat-renderers`）

agent对话框里每一条条目、每一种待处理请求怎么画：自己发的消息、回复、思考、工具调用（命令输出、读写改的文件、搜索、网页、计划、提问、子 agent 等）、待办、错误、提示、上下文压缩、换 CLI，以及权限、计划、提问三种请求卡。它没有自己的模型，只画 agent对话框模型交来的条目；拷贝、展开收起、批准拒绝回答这些操作经回调交给 agent对话框的命令。

- 前端半 `src/client/`：`renderers.ts` 列出自带的渲染器，入口 `index.ts` 在 `apply` 里逐个 `ctx.chatRenderers.register`；视图在 `views/`，`models/` 里是给视图用的纯函数，文案在 `i18n/messages.ts`。
- 登记表的用法：用 `sdk` 的 `defineChatRenderer({ id, match: { kind, versions }, view })` 定义，`id` 写成 `<插件 id>/<名字>`，`kind` 可以写一类（`tool.plan`）或一组（`tool.*`）。条目视图用 `@openatelier/ui` 的 `chatItemView` 包，请求卡用 `pendingRequestView` 包。
- 同一条有几个渲染器都认时的先后：渲染范围给这一类指定了的（`createScope` 的 `preferences`）最先，其次更具体的，同样具体时第三方的排在出厂的前面，再按 `priority`、`id`。「出厂的」看加载器挂的身份，不看 id。所以第三方插件登记同一类的渲染器就能盖过这里的。
- 没有渲染器认的条目由外壳的兜底显示（不在这个插件里）。

需求文档：[0029 渲染器登记表](../../docs/specs/0029-chat-renderer-registry.md)、[0032 自带的渲染器](../../docs/specs/0032-chat-builtin-renderers.md)、[0124 按插件标准核对](../../docs/specs/0124-chat-standard.md)。
