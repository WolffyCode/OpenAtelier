# DeepSeek Harness changes

上次合入的 DSH 提交：`5cbf6b8d614020bb10f4c1343b0f26c61a40767f`

桌面图标取自 OpenAtelier `961b77f1` 的 `apps/desktop/icons`。

产品配置 `apps/desktop-host/openatelier.patch.yml` 禁用 `product-analytics` 和 `desktop-product-telemetry`：OpenAtelier 不采集或发送底座的产品统计，也不加载它依赖的 `deepseekAccount`。

## 口子

| 变更号 | 路径 | 用途 |
|---|---|---|
| 1228-contract-D1 | `scripts/package-dependency-policy.ts` | 主人 2026-12-28 同意。依赖检查由仓库统一分类，插件不能自行声明。`@openatelier/backend-contract` 的导出不依赖共享实例或可变状态，允许重复安装。 |
| 1228-contract-D1 | `scripts/verify-package-dependencies.spec.ts` | 同步完整名单断言，只新增 `@openatelier/backend-contract`，继续拦截其他未经审查的包。 |
| 1228-chat-prose-D1 | `packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx` | 只给回复的正文块加 `data-chat-prose`，流式和结束后都能查找 |
| 1228-chat-prose-D1 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.tsx` | 把调用方给的正文标记放在已有的 Markdown 根元素上，不增加容器 |
| 1228-chat-prose-D1 | `packages/client/ui-chat/tests/coverage-tails.client.spec.tsx` | 验证流式和完成后的正文标记留在同一节点，思考不带标记 |
| 1228-chat-prose-D1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 验证命令输出、工具行和隐藏的回答不在正文里 |
| 1228-references-D1 | `packages/api/session-controller/src/client/sessions/sources.ts` | 允许会话来源提供文件候选与发送写法 |
| 1228-references-D1 | `packages/api/session-controller/src/client/sessions/service.ts` | 和文件上传共用会话及草稿的来源查找 |
| 1228-references-D1 | `packages/api/session-controller/package.json` | 引用文件候选的类型 |
| 1228-references-D1 | `packages/api/session-controller/tsconfig.client.json` | 编译文件候选的类型依赖 |
| 1228-references-D1 | `packages/api/session-controller/tests/session-sources.client.spec.ts` | 验证会话、草稿和注销后的来源查找 |
| 1228-references-D1 | `packages/client/ui-input-trigger/src/types.ts` | 引用序列化和复制可读会话编号 |
| 1228-references-D1 | `packages/client/ui-input-trigger/src/client/controller.ts` | 在发送时把当前会话交给引用的序列化函数 |
| 1228-references-D1 | `packages/client/ui-input-trigger/tests/service.client.spec.ts` | 验证草稿身份随序列化传递 |
| 1228-references-D1 | `packages/client/ui-reference/src/client/index.ts` | 候选、复制和发送使用会话的文件引用提供方，未提供时维持原先写法 |
| 1228-references-D1 | `packages/client/ui-reference/tests/browser-plugin.client.spec.ts` | 验证候选、目录切换、拖入和复制粘贴后发送 |
| 1228-references-D1 | `packages/api/session-controller/README.md` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/api/session-controller/README.zh.md` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/api/session-controller/README.i18n.yaml` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/client/ui-input-trigger/README.md` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/client/ui-input-trigger/README.zh.md` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/client/ui-input-trigger/README.i18n.yaml` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/client/ui-reference/README.md` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/client/ui-reference/README.zh.md` | 文件引用接口的说明和中英配对记录 |
| 1228-references-D1 | `packages/client/ui-reference/README.i18n.yaml` | 文件引用接口的说明和中英配对记录 |
| 1228-paste-D1 | `packages/client/ui-conversation/src/client/service.ts` | 提供可撤销的粘贴文本转换登记，随窗口释放 |
| 1228-paste-D1 | `packages/client/ui-conversation/src/client/contract/draft-editor.ts` | 键盘接口允许在粘贴时读取转换函数 |
| 1228-paste-D1 | `packages/client/ui-conversation/src/client/input/hub.ts` | 按当前会话查找粘贴转换函数 |
| 1228-paste-D1 | `packages/client/ui-conversation/src/client/input/facade.ts` | 编辑器按需读取当前转换函数 |
| 1228-paste-D1 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 把即时读取的转换函数交给键盘事件 |
| 1228-paste-D1 | `packages/client/ui-conversation/src/client/input/editor/keymap.ts` | 有转换函数才读取 HTML，仍用一次文字插入，文件照常接收 |
| 1228-paste-D1 | `packages/client/ui-conversation/tests/apply-inject.client.spec.tsx` | 验证未登记、登记、撤销及文件和文字一起粘贴 |
| 1228-paste-D1 | `packages/client/ui-conversation/README.md` | 说明粘贴转换入口和默认行为 |
| 1228-paste-D1 | `packages/client/ui-conversation/README.zh.md` | 说明粘贴转换入口和默认行为 |
| 1228-paste-D1 | `packages/client/ui-conversation/README.i18n.yaml` | 粘贴转换说明的中英配对记录 |
| 1228-analytics-D1 | `apps/desktop-host/src/desktop-bundles.ts` | 宿主在插件启动前校验产品统计与发送端均已停用，普通插件无法在自身加载前拒绝错误配置 |
| 1228-analytics-D1 | `apps/desktop-host/tests/desktop-bundles.spec.ts` | 分别启用采集端、发送端，验证宿主在加载前拒绝 |
| 1228-cleanup-D1 | `apps/desktop-host/src/quit-inspection.ts` | 只有宿主持有退出检查的 IPC 回调。查工作区活动和命令行对话数，不再从底座会话找任务和提醒 |
| 1228-cleanup-D1 | `apps/desktop-host/src/update-tasks.ts` | 插件不能接管宿主的准入锁。冻结复查和解锁只查工作区登记的活动，不再读底座的任务列表 |
| 1228-cleanup-D1 | `apps/desktop-host/package.json` | 移除退出、更新检查不再使用的底座 agent、任务和定时依赖，插件不能改变宿主的依赖清单 |
| 1228-cleanup-D1 | `apps/desktop-host/tsconfig.json` | 移除上述宿主依赖对应的编译引用 |
| 1228-cleanup-D1 | `apps/desktop-host/tests/quit-inspection.spec.ts` | 在宿主退出入口验证命令行对话计数和查不到状态时的提醒 |
| 1228-cleanup-D1 | `apps/desktop/tests/host-update-tasks.spec.ts` | 在宿主更新入口验证两家命令行对话、登记的工作和冻结复查 |
| 1228-cleanup-D1 | `apps/desktop/scripts/test-host-updates.ts` | 宿主更新实测使用私有应用目录，移除为底座 agent 设置的预设 |
| 1228-cleanup-D1 | `apps/desktop/tests/fixtures/host-update-control.mjs` | 更新实测插件只依赖工作区和连接，不需要底座任务服务 |
| 1228-cleanup-D1 | `apps/desktop/tests/fixtures/host-update-qualification.mjs` | 在真实宿主里通过工作区活动验证准入锁和复查，移除底座假模型和任务 |
| 1228-cleanup-D1 | `apps/desktop/scripts/test-workspace-updates.ts` | 移除桌面更新窗口用例的底座 agent 预设 |
| 1228-cleanup-D1 | `apps/desktop/tests/fixtures/workspace-update-host.mjs` | 桌面窗口用例向工作区登记活动，不再创建底座会话 |
| 1228-cleanup-D1 | `apps/desktop/tests/fixtures/workspace-updates.mjs` | 窗口用例验证已登记活动阻止安装、活动结束后才允许停机 |
| 1228-cleanup-D1 | `scripts/no-nested-ternary.baseline.json` | 移除底座假模型用例的嵌套条件例外 |
| 1228-cleanup-D1 | `scripts/no-unknown-casts.baseline.json` | 移除底座 agent 替身的类型断言例外 |
| 1228-cleanup-D1 | `apps/desktop/README.md` | 宿主退出和更新检查的任务来源（英文） |
| 1228-cleanup-D1 | `apps/desktop/README.zh.md` | 宿主退出和更新检查的任务来源（中文） |
| 1228-cleanup-D1 | `apps/desktop/README.i18n.yaml` | 宿主退出和更新检查的任务来源（双语校验） |
| 1228-cleanup-D1 | `apps/desktop/tests/README.md` | 宿主更新检查用例的活动来源与覆盖范围（英文） |
| 1228-cleanup-D1 | `apps/desktop/tests/README.zh.md` | 宿主更新检查用例的活动来源与覆盖范围（中文） |
| 1228-cleanup-D1 | `apps/desktop/tests/README.i18n.yaml` | 宿主更新检查用例的活动来源与覆盖范围（双语校验） |
| 1227-hover-key | `packages/client/ui-chat/src/client/chat/MessageIconActions.module.css` | 底座消息行按自身类型匹配悬停和键盘焦点，避免无关元素检查后续消息。插件不持有消息行的样式 |
| 1227-hover | `packages/client/ui-chat/src/client/chat/MessageIconActions.module.css` | 消息操作行的悬停和键盘焦点规则由底座持有，插件无法移除其后代选择器。由消息行传递可见度，避免指针跨卡边时重算所有消息操作行 |
| 1227-crash | `packages/client/ui-renderer/src/client/index.ts` | 插件自己的错误边界要把接线错误照旧往上抛，认不出就会把装错当成内容出错盖住 |
| 1227-D141 | `packages/client/ui-chat/tests/chat-apply.client.spec.tsx` | 插件无法给聊天组件的独立测试注入工作区文件服务，补齐测试替身。 |
| 1227-D141 | `packages/client/ui-chat/tests/apply-inject.client.spec.tsx` | 插件无法给聊天组件的独立测试注入工作区文件服务，补齐测试替身。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/markdown/literal-links.ts` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/markdown/MarkdownDelegate.tsx` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/icons/index.tsx` | 原图浮层、图标和本地化标签由共享组件内部创建，插件无法接管缩放和复原。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/icons/artwork.ts` | 原图浮层、图标和本地化标签由共享组件内部创建，插件无法接管缩放和复原。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/ImageLightbox.tsx` | 原图浮层、图标和本地化标签由共享组件内部创建，插件无法接管缩放和复原。 |
| 1227-D141 | `packages/client/ui-primitives/src/client/ImageLightbox.module.css` | 原图浮层、图标和本地化标签由共享组件内部创建，插件无法接管缩放和复原。 |
| 1227-D141 | `packages/client/ui-primitives/README.zh.md` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-primitives/README.md` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-primitives/README.i18n.yaml` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-conversation/src/client/locales.ts` | 原图浮层、图标和本地化标签由共享组件内部创建，插件无法接管缩放和复原。 |
| 1227-D141 | `packages/client/ui-chat/tests/file-checks.client.spec.ts` | 查询随会话绑定共享和释放，外部插件拿不到正文渲染器的查询生命周期。 |
| 1227-D141 | `packages/client/ui-chat/src/client/locale.ts` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-chat/src/client/file-checks.ts` | 查询随会话绑定共享和释放，外部插件拿不到正文渲染器的查询生命周期。 |
| 1227-D141 | `packages/client/ui-chat/src/client/contract/slots.ts` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-chat/src/client/apply.ts` | 正文解析和会话目录分别由 Markdown 与聊天视图持有，插件无法在行内核实路径并复用打开动作。 |
| 1227-D141 | `packages/client/ui-chat/README.zh.md` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-chat/README.md` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-chat/README.i18n.yaml` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-attachment/src/client/labels.ts` | 原图浮层、图标和本地化标签由共享组件内部创建，插件无法接管缩放和复原。 |
| 1227-D141 | `packages/client/ui-attachment/README.zh.md` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-attachment/README.md` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-D141 | `packages/client/ui-attachment/README.i18n.yaml` | 同步组件说明及双语校验，插件文档不能替代底座的公开说明。 |
| 1227-130-D3 | `packages/client/ui-deliverables/src/client/ChangedFiles.tsx` | 虚拟列表卸载文件行时行内状态会丢失，允许列表按路径管理已有差异的展开状态 |
| 1227-130-D2 | `packages/client/ui-deliverables/README.i18n.yaml` | 文件行和差异预览只接收对话轮次号，插件没有轮次号时无法复用，提供传入已有文件差异的组件 |
| 1227-130-D2 | `packages/client/ui-deliverables/README.md` | 文件行和差异预览只接收对话轮次号，插件没有轮次号时无法复用，提供传入已有文件差异的组件 |
| 1227-130-D2 | `packages/client/ui-deliverables/README.zh.md` | 文件行和差异预览只接收对话轮次号，插件没有轮次号时无法复用，提供传入已有文件差异的组件 |
| 1227-130-D2 | `packages/client/ui-deliverables/src/client/ChangedFiles.tsx` | 文件行和差异预览只接收对话轮次号，插件没有轮次号时无法复用，提供传入已有文件差异的组件 |
| 1227-130-D2 | `packages/client/ui-deliverables/src/client/index.ts` | 文件行和差异预览只接收对话轮次号，插件没有轮次号时无法复用，提供传入已有文件差异的组件 |
| 1227-130-D1 | `packages/client/ui-conversation/README.i18n.yaml` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/README.md` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/README.zh.md` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/src/client/contract/draft-editor.ts` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/src/client/contract/input.ts` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/src/client/input/editor/keymap.ts` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/src/client/input/facade.ts` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/src/client/input/hub.ts` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-130-D1 | `packages/client/ui-conversation/tests/keymap-routing.client.spec.tsx` | 输入法和菜单处理后的发送判定在编辑器内部，视图插件拿不到该时机。允许插件按会话要求修饰键发送，普通回车换行 |
| 1227-fork-home | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 嵌入空白页的滚动容器和问候语都在插件输入区外，由页面先收留白、矮时隐藏问候语，溢出从输入区开始显示 |
| 1227-D122 | `packages/api/session-controller/src/client/sessions/sources.ts` | 会话来源原来只能回答命令和归档，增加可选文件上传，空白草稿沿用命令归属。 |
| 1227-D122 | `packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` | 测试替身明确返回无文件上传能力。 |
| 1227-D122 | `packages/api/session-controller/src/client/sessions/service.ts` | 让输入框向会话来源查询上传能力。 |
| 1227-D122 | `packages/client/ui-conversation/src/client/service.ts` | 原上传仅支持本地会话，外部来源复用草稿上传、重试以及撤回后的文件回执。 |
| 1227-D122 | `packages/client/ui-conversation/src/client/apply.ts` | 选择和拖入文件时，向已登记的会话交付文件本身。原入口在插件收到文件之前已将其换成路径。 |
| 1227-clock-D1 | `packages/client/ui-chat/README.i18n.yaml` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/README.md` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/README.zh.md` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/src/client/chat/ChatFlow.tsx` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/src/client/chat/TurnTailNodeView.tsx` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/src/client/chat/message-chrome.ts` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-clock-D1 | `packages/client/ui-chat/src/client/contract/chat-nodes.ts` | 工作中和结束后的计时由底座绘制，插件无法改写已发布的起止事件，沿用轮次数据订阅后到的起止时间和停止标记 |
| 1227-turn-D1 | `packages/client/ui-chat/README.i18n.yaml` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/README.md` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/README.zh.md` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/AssistantNodeView.tsx` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/ChatFlow.tsx` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/ReasoningRow.tsx` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/TurnTailNodeView.tsx` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/message-chrome.ts` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/register-node-renderers.ts` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/turn-assistant.ts` | 内置复制按钮没有替换正文的插槽，按轮收集原消息并按身份去重 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/chat/use-disclosure.ts` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/contract/chat-nodes.ts` | 内置复制按钮没有替换正文的插槽，按轮收集原消息并按身份去重 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/contract/slots.ts` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/src/client/conversation-nodes/turn-tail.ts` | 内置复制按钮没有替换正文的插槽，按轮收集原消息并按身份去重 |
| 1227-turn-D1 | `packages/client/ui-chat/tests/chat-snapshot-fixture.client.ts` | 内置复制按钮没有替换正文的插槽，按轮收集原消息并按身份去重 |
| 1227-turn-D1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-chat/tests/conversation-node-definitions.client.spec.ts` | 内置复制按钮没有替换正文的插槽，按轮收集原消息并按身份去重 |
| 1227-turn-D1 | `packages/client/ui-chat/tests/reasoning-row.client.spec.tsx` | 思考块只在首次挂载时读插件提供的开合偏好，正文插槽无法设置外层开合 |
| 1227-turn-D1 | `packages/client/ui-conversation/README.i18n.yaml` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-conversation/README.md` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-conversation/README.zh.md` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1227-turn-D1 | `packages/client/ui-conversation/src/client/contract/conversation.ts` | 内置过程和时间行没有替换插槽，区分来源记录的轮次起止和日志时间，供时钟和停止行共用 |
| 1226-visible-D2 | `packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/README.i18n.yaml` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/README.md` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/README.zh.md` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.tsx` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/tests/markdown-render-units.client.spec.tsx` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D2 | `packages/client/ui-primitives/tests/markdown.client.spec.tsx` | 回复里的单个换行照样显示（`keepLineBreaks`），流式和完成后一样 |
| 1226-visible-D3 | `packages/client/ui-chat/README.i18n.yaml` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-chat/README.md` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-chat/README.zh.md` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-chat/src/client/conversation-nodes/event-projection.ts` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-chat/src/client/conversation-nodes/turn-error.ts` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-visible-D3 | `packages/client/ui-conversation/src/client/contract/records.ts` | 失败行先说原因（`reason`），另外的原话折叠，不重复 |
| 1226-paseo-D1 | `pnpm-workspace.yaml` | Paseo 六个包换到 0.22.4；它带的 Claude SDK 0.3.354 照旧不装附带的 claude 程序，只用本机装的 |
| 1226-paseo-D1 | `apps/desktop/scripts/daemon-compiler.mjs` | 注释里核过的 Paseo 版本改成 0.22.4 |
| 1226-paseo-D1 | `apps/desktop/tests/runtime-overrides.spec.ts` | 用例里的 Claude SDK 版本跟到 0.3.354 |
| 1225-switch-D2 | `packages/client/ui-chat/src/client/index.ts` | 导出“已完成，用时”那一行的组件，OpenAtelier 在前面加上是谁答的 |
| 1225-pack-D2 | `apps/desktop/tests/prepare-runtime-patches.spec.ts` | 不进包的补丁多了 tsdown 一个 |
| 1225-pack-D2 | `apps/desktop/scripts/runtime-patch-policy.ts` | tsdown 的补丁只在构建时用，不进桌面包（0326-D1 加补丁时漏了归类） |
| 1225-pack-D1 | `apps/desktop/scripts/prepare-package-set.ts` | 要打进桌面包的私有包从依赖里读出来，不再手写名单，新加的包不会漏 |
| 1225-pack-D1 | `apps/desktop/tests/prepare-package-set.spec.ts` | 缺品牌包的用例只去掉品牌包这一个依赖 |
| 1225-models-D5 | `vitest.config.ts` | 单测一律先跑 `openatelier/scripts/test-agent-commands.ts`：按名字启动这台电脑的 claude、codex、reclaude 就报错 |
| 1225-drop-deepseek-D1 | `apps/desktop-host/package.json` | 桌面宿主不再依赖内置 DeepSeek agent 的适配包 |
| 1225-drop-deepseek-D1 | `apps/desktop/scripts/prepare-package-set.ts` | 打包清单去掉内置 DeepSeek agent 的适配包 |
| 1225-drop-deepseek-D1 | `scripts/verify-package-readme-model-experience.ts` | 检查名单去掉内置 DeepSeek agent 的适配包 |
| 1225-drop-deepseek-D1 | `tsconfig.base.json` | 去掉内置 DeepSeek agent 适配包的源码路径 |
| 1225-drop-deepseek-D1 | `tsconfig.host.json` | 去掉内置 DeepSeek agent 适配包的引用 |
| 1225-roles-D3 | `packages/preset/agent-preset-registry/src/display.ts` | “开发者工具关着时不列 PTC、极简”的判断搬到公共显示层，设置里的工作方式也用它 |
| 1225-roles-D3 | `packages/client/ui-agent-preset/src/client/settings-store.ts` | 那条判断改从公共显示层转出，用它的几处不变 |
| 1224-catalog-D1 | `scripts/gen-config-catalog.ts` | 配置目录跳过没有入口的 OA 包；外观服务登记归哪份说明；接口目录跟上现在的服务 |
| 1224-catalog-D1 | `scripts/gen-config-catalog.spec.ts` | 配置目录跳过没有入口的 OA 包；外观服务登记归哪份说明；接口目录跟上现在的服务 |
| 1224-catalog-D1 | `scripts/gen-cordis-catalog.ts` | 配置目录跳过没有入口的 OA 包；外观服务登记归哪份说明；接口目录跟上现在的服务 |
| 1224-catalog-D1 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 配置目录跳过没有入口的 OA 包；外观服务登记归哪份说明；接口目录跟上现在的服务 |
| 1224-appearance-D6 | `packages/client/ui-sidebar-documentpreview/tests/source-editor.client.spec.ts` | 编辑器收主题和行号，用例跟上 |
| 1224-appearance-D6 | `packages/client/ui-sidebar-documentpreview/tests/source-body.client.spec.tsx` | 编辑器收主题和行号，用例跟上 |
| 1224-appearance-D6 | `packages/client/ui-sidebar-terminal/tests/terminal-body.client.spec.tsx` | 编辑器收主题和行号，用例跟上 |
| 1224-appearance-D3 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-commands/src/client/PopupSelectView.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-conversation/src/client/queue/QueueDock.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-conversation/src/client/skeleton/ContextMeter.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-conversation/src/client/skeleton/HeroShell.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-conversation/src/client/skeleton/InputBar.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-input-trigger/src/client/MenuView.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-model-selection/src/client/ModelSelect.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-permission-presets/src/client/PermissionSelect.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Button.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Checkbox.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/ConfigField.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/HoverCard.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Input.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Menu.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/MenuGroup.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Modal.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Pill.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/RiskConfirmation.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/SearchField.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/SegmentedControl.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/SegmentedTabs.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/ShortcutKeys.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Tag.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Toast.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-primitives/src/client/Tooltip.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-user-questions/src/client/PlanReviewPanel.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D3 | `packages/client/ui-user-questions/src/client/QuestionComposer.module.css` | 写死的字号改成跟着界面字号走 |
| 1224-appearance-D2 | `apps/desktop-host/tests/desktop-bundles.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `apps/web/tests/settings-chrome.e2e.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-layout/src/client/theme-presenter.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-layout/tests/theme-presenter.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-plugin-manager/src/client/manager-store.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-plugin-manager/tests/manager-store.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-schedule/src/client/TaskManagerPage.module.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-settings-account/tests/account.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-settings-account/tests/onboarding.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-sidebar-terminal/src/client/terminal.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-sidebar-terminal/tests/terminal-body.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/package.json` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/README.i18n.yaml` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/README.md` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/README.zh.md` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/boot-theme.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/appearance.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/error-codes.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/index.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/index.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/styles/base.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/styles/gradient-shadow-text.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/theme-settings.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/appearance.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/apply.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/boot-theme.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/config.host.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/theme.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tsconfig.client.json` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tsconfig.host.json` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/extensions/cordis-client-runner/src/client/guard.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/extensions/cordis-client-runner/tests/guard.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/test-support/client-runtime/src/index.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/test-support/client-runtime/src/theme.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D1 | `packages/client/ui-deliverables/src/client/FileDiff.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-deliverables/src/client/FileDiff.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/package.json` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/README.i18n.yaml` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/README.md` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/README.zh.md` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/code-highlighting.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/code-look.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/CodeFrame.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/CodeFrame.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/DiffBlock.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/DiffBlock.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/index.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/code-theme.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/CodeLines.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/CodeLines.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/diff-fence.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/diff-lines.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/diff-lines.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/highlight.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/markdown/JsonBlock.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/ReadBlock.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/src/client/ReadBlock.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/tests/code-card-controls.client.spec.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/tests/code-look.client.spec.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/tests/code-theme.client.spec.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-primitives/tests/diff-fence.client.spec.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/src/client/code/CodeBody.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/src/client/source/editor.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/src/client/source/source-preview.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/src/client/source/SourceBody.module.css` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/src/client/store.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/src/client/TextPreview.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/tests/code-body.client.spec.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/tests/face.client.spec.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/tests/store.client.spec.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-sidebar-documentpreview/tests/text-preview.client.spec.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-tool/src/client/tool/components/ToolIo.tsx` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/client/ui-tool/src/client/tool/models/diff-card-model.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/util/code-language/README.i18n.yaml` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/util/code-language/README.md` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/util/code-language/README.zh.md` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/util/code-language/src/code-look.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-appearance-D1 | `packages/util/code-language/src/index.ts` | 代码主题、行号、长行换行由放代码的那一块决定，不写死；改动能带行号 |
| 1224-corners-D1 | `apps/desktop/src/main.ts` | 主窗口红绿灯组左移 1（x 16 → 15），红灯圆心落在 (22, 20)，跟左栏图标同一列、跟顶栏同一行 |
| 1224-corners-D1 | `apps/desktop/tests/welcome-startup.spec.ts` | 主窗口红绿灯组左移 1（x 16 → 15），红灯圆心落在 (22, 20)，跟左栏图标同一列、跟顶栏同一行；假 Electron 补上 `app.once`，启动用例重新跑得起来 |
| 1224-notices-D1 | `apps/desktop/src/ipc.ts` | 通知发成系统通知：显示、收走、点了回到那条、没放行时告诉页面、打开系统设置 |
| 1224-notices-D1 | `apps/desktop/src/main.ts` | 通知发成系统通知：显示、收走、点了回到那条、没放行时告诉页面、打开系统设置 |
| 1224-notices-D1 | `apps/desktop/src/notices.ts` | 通知发成系统通知：显示、收走、点了回到那条、没放行时告诉页面、打开系统设置 |
| 1224-notices-D1 | `apps/desktop/src/preload-app.ts` | 通知发成系统通知：显示、收走、点了回到那条、没放行时告诉页面、打开系统设置 |
| 1224-notices-D1 | `apps/desktop/tests/notices.spec.ts` | 通知发成系统通知：显示、收走、点了回到那条、没放行时告诉页面、打开系统设置 |
| 1224-general-D2 | `apps/desktop/tests/macos-signature.spec.ts` | Mac 包带上菜单栏图标 |
| 1224-general-D2 | `apps/desktop/tests/welcome-startup.spec.ts` | 桌面版的设置文件多存一项“关掉窗口后继续在后台运行” |
| 1224-general-D2 | `apps/desktop-host/src/quit-inspection.ts` | 退出前的查询带上有几个对话在跑，给菜单栏图标用 |
| 1224-general-D2 | `apps/desktop-host/src/update-tasks.ts` | 查有没有任务在跑挪到 `@openatelier/power`，网页版也能用 |
| 1224-general-D2 | `apps/desktop-host/tests/quit-inspection.spec.ts` | 退出前的查询带上有几个对话在跑，给菜单栏图标用 |
| 1224-general-D2 | `apps/desktop/README.i18n.yaml` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/README.md` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/README.zh.md` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/scripts/electron-builder-config.mjs` | Mac 包带上菜单栏图标 |
| 1224-general-D2 | `apps/desktop/src/background.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/src/host-process.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/src/ipc.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/src/locale.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/src/main.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/src/preload-app.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/src/settings-file.ts` | 桌面版的设置文件多存一项“关掉窗口后继续在后台运行” |
| 1224-general-D2 | `apps/desktop/src/settings.ts` | 桌面版的设置文件多存一项“关掉窗口后继续在后台运行” |
| 1224-general-D2 | `apps/desktop/src/tray.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/tests/background.spec.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/tests/main-startup.spec.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D2 | `apps/desktop/tests/settings-file.spec.ts` | 桌面版的设置文件多存一项“关掉窗口后继续在后台运行” |
| 1224-general-D2 | `apps/desktop/tests/settings.spec.ts` | 桌面版的设置文件多存一项“关掉窗口后继续在后台运行” |
| 1224-general-D2 | `apps/desktop/tests/tray.spec.ts` | Mac 菜单栏图标、开机启动、关窗口就退出的开关，以及给设置页用的桥 |
| 1224-general-D1 | `apps/web/tests/bonus-notice.e2e.ts` | 用例和快照跟上“简体中文” |
| 1224-general-D1 | `apps/web/tests/desktop-locale.e2e.ts` | 用例和快照跟上“简体中文” |
| 1224-general-D1 | `apps/web/tests/expected/desktop-locale/automatic.expected.md` | 用例和快照跟上“简体中文” |
| 1224-general-D1 | `apps/web/tests/expected/settings-chrome/dialog.expected.md` | 用例和快照跟上“简体中文” |
| 1224-general-D1 | `apps/web/tests/plugin-manager.e2e.ts` | 用例和快照跟上“简体中文” |
| 1224-general-D1 | `apps/web/tests/settings-chrome.e2e.ts` | 用例和快照跟上“简体中文” |
| 1224-general-D1 | `packages/client/locale/README.i18n.yaml` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/README.md` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/README.zh.md` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/src/client/index.ts` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/src/client/settings-store.ts` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/tests/apply.client.spec.ts` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/tests/language-row.client.spec.tsx` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/tests/locale.client.spec.ts` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-general-D1 | `packages/client/locale/tests/settings-store.client.spec.ts` | 语言能选“跟随系统”：去掉存下的偏好；选择没存上时退回后台存着的，并告诉调用方；连着换几次时不被前面的回声拉回去；中文的名字写成“简体中文” |
| 1224-about-D2 | `apps/desktop/scripts/electron-builder-config.mjs` | 签名的安装包从 OpenAtelier 自己的 GitHub 发布读更新，不读 DeepSeek 的下载站 |
| 1224-about-D2 | `apps/desktop/scripts/package-macos.ts` | 签名的安装包从 OpenAtelier 自己的 GitHub 发布读更新，不读 DeepSeek 的下载站 |
| 1224-about-D2 | `apps/desktop/scripts/packaged-update-feed.d.mts` | 签名的安装包从 OpenAtelier 自己的 GitHub 发布读更新，不读 DeepSeek 的下载站 |
| 1224-about-D2 | `apps/desktop/scripts/packaged-update-feed.mjs` | 签名的安装包从 OpenAtelier 自己的 GitHub 发布读更新，不读 DeepSeek 的下载站 |
| 1224-about-D2 | `apps/desktop/tests/desktop-channel-version.spec.ts` | 签名的安装包从 OpenAtelier 自己的 GitHub 发布读更新，不读 DeepSeek 的下载站 |
| 1224-about-D2 | `apps/desktop/tests/installer-packaging.spec.ts` | 签名的安装包从 OpenAtelier 自己的 GitHub 发布读更新，不读 DeepSeek 的下载站 |
| 1224-about-D1 | `apps/desktop/README.i18n.yaml` | 写明关于页怎么操作更新，GitHub 上的清单不带安装编号 |
| 1224-about-D1 | `apps/desktop/README.md` | 写明关于页怎么操作更新，GitHub 上的清单不带安装编号 |
| 1224-about-D1 | `apps/desktop/README.zh.md` | 写明关于页怎么操作更新，GitHub 上的清单不带安装编号 |
| 1224-about-D1 | `apps/desktop/src/ipc.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/src/main.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/src/preload-app.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/src/update-coordinator.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/src/update-presentation.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/src/update-source.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/src/updates/electron-updater/provider.ts` | 更新清单在 GitHub 上时，不发安装编号和来源请求头 |
| 1224-about-D1 | `apps/desktop/tests/expected/update-status-zh.json` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/tests/main-startup.spec.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/tests/preload-app.spec.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/tests/update-coordinator.spec.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/desktop/tests/update-presentation.spec.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `apps/web/tests/desktop-updates.e2e.ts` | 假桌面的更新状态写明从哪读更新 |
| 1224-about-D1 | `apps/desktop/tests/update-provider.spec.ts` | 更新清单在 GitHub 上时，不发安装编号和来源请求头 |
| 1224-about-D1 | `apps/desktop/tests/update-source.spec.ts` | 设置的关于页能检查、下载、取消、重启安装；状态带更新说明、大小、有没有更新源、位置对不对；壳子不为它弹框 |
| 1224-about-D1 | `packages/client/ui-settings-general/src/types.ts` | 桌面更新桥的类型加上关于页用的几个操作和状态 |
| 1224-about-D3 | `packages/client/modules/README.i18n.yaml` | 主机换了构建时，撤回提示后仍能查到，关于页据此写明 |
| 1224-about-D3 | `packages/client/modules/README.md` | 主机换了构建时，撤回提示后仍能查到，关于页据此写明 |
| 1224-about-D3 | `packages/client/modules/README.zh.md` | 主机换了构建时，撤回提示后仍能查到，关于页据此写明 |
| 1224-about-D3 | `packages/client/modules/src/client/entries.ts` | 主机换了构建时，撤回提示后仍能查到，关于页据此写明 |
| 1224-about-D3 | `packages/client/modules/src/client/release-change.ts` | 主机换了构建时，撤回提示后仍能查到，关于页据此写明 |
| 1224-about-D3 | `packages/client/modules/tests/entries.client.spec.ts` | 主机换了构建时，撤回提示后仍能查到，关于页据此写明 |
| 1224-keys-D1 | `apps/desktop/src/ipc.ts` | 桌面版能从快捷键页打开存键的文件 |
| 1224-keys-D1 | `apps/desktop/src/keybindings.ts` | 桌面版能从快捷键页打开存键的文件 |
| 1224-keys-D1 | `apps/desktop/src/keyboard.ts` | 桌面版能从快捷键页打开存键的文件 |
| 1224-keys-D1 | `apps/desktop/src/preload-app.ts` | 桌面版能从快捷键页打开存键的文件 |
| 1224-keys-D1 | `apps/desktop/tests/keyboard.spec.ts` | 桌面版能从快捷键页打开存键的文件 |
| 1224-keys-D1 | `apps/desktop/tests/preload-app.spec.ts` | 桌面版能从快捷键页打开存键的文件 |
| 1224-keys-D1 | `apps/web/tests/expected/shortcuts-desktop/fixed-conflict.expected.md` | 用例和快照跟上改过的命令名字 |
| 1224-keys-D1 | `apps/web/tests/expected/shortcuts-workspace/macos-defaults.expected.md` | 用例和快照跟上改过的命令名字 |
| 1224-keys-D1 | `apps/web/tests/expected/shortcuts/en-US.expected.md` | 用例和快照跟上改过的命令名字 |
| 1224-keys-D1 | `apps/web/tests/expected/shortcuts/zh-CN.expected.md` | 用例和快照跟上改过的命令名字 |
| 1224-keys-D1 | `apps/web/tests/shortcuts-panels.e2e.ts` | 用例和快照跟上改过的命令名字 |
| 1224-keys-D1 | `packages/client/shortcuts/README.i18n.yaml` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/README.md` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/README.zh.md` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/src/client/index.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/src/client/registry.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/src/client/types.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/src/configuration.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/src/persistence.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/tests/configuration.client.spec.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/tests/fixed-input.client.spec.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/tests/persistence.client.spec.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/shortcuts/tests/service.client.spec.ts` | 快捷键服务：命令和固定操作写明归哪一组、排第几，能列鼠标手势；一次写入就把别的命令的键拿过来；跟默认一样的键不算改过；能查默认键、重新读、打开配置文件；浏览器占着的 ⇧⌘N、T、W 不让绑 |
| 1224-keys-D1 | `packages/client/ui-approval/src/client/index.ts` | 批准的两个固定键归进快捷键页的“对话”一组，名字写明是批准 |
| 1224-keys-D1 | `packages/client/ui-approval/src/client/locales.ts` | 批准的两个固定键归进快捷键页的“对话”一组，名字写明是批准 |
| 1224-keys-D1 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 批准的两个固定键归进快捷键页的“对话”一组，名字写明是批准 |
| 1224-keys-D1 | `packages/client/ui-conversation/src/client/apply.ts` | 发送、停止这些固定操作归进快捷键页的“对话”一组，名字写成大白话 |
| 1224-keys-D1 | `packages/client/ui-conversation/src/client/locales.ts` | 发送、停止这些固定操作归进快捷键页的“对话”一组，名字写成大白话 |
| 1224-keys-D1 | `packages/client/ui-open-in-app/src/client/index.ts` | “在本地打开”归进快捷键页的“对话”一组 |
| 1224-keys-D1 | `packages/client/ui-sidebar-right/src/client/locales.ts` | 关掉、刷新页签归进快捷键页的“选中的卡”一组，名字按页签写 |
| 1224-keys-D1 | `packages/client/ui-sidebar-right/src/client/shortcuts.ts` | 关掉、刷新页签归进快捷键页的“选中的卡”一组，名字按页签写 |
| 1224-keys-D1 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 新会话和对话的几条命令归进快捷键页的组 |
| 1224-small-D4 | `packages/client/ui-chat/src/client/chat/ReasoningRow.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/client/ui-chat/tests/reasoning-row.client.spec.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/client/ui-primitives/src/client/SearchBlock.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/client/ui-primitives/tests/search-block.client.spec.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/client/ui-skill/src/client/SkillRow.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/client/ui-skill/tests/skill-row.client.spec.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/computer-use/cua/src/client/actions/ActionRow.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D4 | `packages/computer-use/cua/tests/action-row.client.spec.tsx` | 折叠的思考、技能、电脑操作和搜索卡中间行参与对话查找，定位时展开 |
| 1224-small-D5 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 给失败用例的模型错误补全必填错误码 |
| 1224-small-D2 | `apps/web/tests/support.ts` | 先悬停工作区行，再查找此时才显示的新会话按钮 |
| 1224-small-D3 | `apps/web/tests/home-whale.e2e.ts` | 首页保留窄窗和草稿编辑验证，移除已下线的鲸鱼动画断言 |
| 1224-small-D2 | `apps/web/tests/access-confirmation.e2e.ts` | 权限选择和确认弹窗用现行的完全访问文案 |
| 1224-small-D2 | `apps/web/tests/expected/access-confirmation/current-session-picker.expected.md` | 权限选择和确认弹窗用现行的完全访问文案 |
| 1224-small-D2 | `apps/web/tests/expected/access-confirmation/slash-picker.expected.md` | 权限选择和确认弹窗用现行的完全访问文案 |
| 1224-small-D2 | `apps/web/tests/expected/access-confirmation/ui.expected.md` | 权限选择和确认弹窗用现行的完全访问文案 |
| 1224-small-D2 | `apps/web/tests/forge-panel.e2e.ts` | 权限选择和确认弹窗用现行的完全访问文案 |
| 1224-small-D1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 验证同一轮只显示一次失败原因 |
| 1224-small-D1 | `packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx` | 失败的轮次保持展开，由说明原因的错误行报告一次 |
| 1224-small-D1 | `packages/client/ui-chat/src/client/locale.ts` | 失败的轮次保持展开，由说明原因的错误行报告一次 |
| 1223-small-D2 | `apps/web/tests/expected/settings-chrome/dialog-en.expected.md` | 网页预览页选数据源的那一页在启动屏上面，两份用例等启动屏的标记，跟上改过的字和多行命令的画法，不再查已删的鲸鱼图 |
| 1223-small-D2 | `apps/web/tests/expected/settings-chrome/dialog-no-browser.expected.md` | 网页预览页选数据源的那一页在启动屏上面，两份用例等启动屏的标记，跟上改过的字和多行命令的画法，不再查已删的鲸鱼图 |
| 1223-small-D2 | `apps/web/tests/expected/settings-chrome/dialog.expected.md` | 网页预览页选数据源的那一页在启动屏上面，两份用例等启动屏的标记，跟上改过的字和多行命令的画法，不再查已删的鲸鱼图 |
| 1223-small-D2 | `apps/web/tests/preview-boot.e2e.ts` | 网页预览页选数据源的那一页在启动屏上面，两份用例等启动屏的标记，跟上改过的字和多行命令的画法，不再查已删的鲸鱼图 |
| 1223-small-D2 | `apps/web/tests/settings-chrome.e2e.ts` | 网页预览页选数据源的那一页在启动屏上面，两份用例等启动屏的标记，跟上改过的字和多行命令的画法，不再查已删的鲸鱼图 |
| 1223-small-D2 | `packages/experimental/webworker-runtime/src/client/source-chooser.ts` | 网页预览页选数据源的那一页在启动屏上面，两份用例等启动屏的标记，跟上改过的字和多行命令的画法，不再查已删的鲸鱼图 |
| 1223-small-D1 | `packages/client/ui-primitives/README.i18n.yaml` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/README.md` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/README.zh.md` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/src/client/DisclosureRow.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/src/client/ansi.ts` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/src/client/folded-find.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-primitives/src/client/index.ts` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/src/client/tool/ToolCallTree.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/src/client/tool/components/ProgramCallRow.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/src/client/tool/components/QuestionToolRow.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/src/client/tool/components/ToolRow.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/src/client/tool/models/folded-words.ts` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/src/client/tool/toolviews/bash-sample.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 1223-small-D1 | `packages/client/ui-tool/tests/folded-find.client.spec.tsx` | 没点开的工具行里的字，对话里能搜到，走到时展开 |
| 0329-E5 | `packages/subagent/subagent/src/projection-types.ts` | 子 agent 的投影说出最后一轮没做完是因为什么（出错、到了输出上限、被规则拦下、被停下），取代只说是不是出错的那一项 |
| 0329-E5 | `packages/subagent/subagent/src/projection.ts` | 子 agent 的投影说出最后一轮没做完是因为什么（出错、到了输出上限、被规则拦下、被停下），取代只说是不是出错的那一项 |
| 0329-E5 | `packages/subagent/subagent/tests/timing-projection.spec.ts` | 子 agent 的投影说出最后一轮没做完是因为什么（出错、到了输出上限、被规则拦下、被停下），取代只说是不是出错的那一项 |
| 0329-E2 | `packages/client/tsdown.client.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/client/ui-chat/src/client/index.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/package.json` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/src/agent-message-text.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/src/continuation-messages.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/src/projection-types.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/src/projection.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/tests/agent-message-text.spec.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `packages/subagent/subagent/tests/timing-projection.spec.ts` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-E2 | `tsconfig.base.json` | 子 agent 的投影说出最后一轮是不是出错结束；主对话交来的话能去掉只给模型看的头尾，前端包可以直接打进去；导出触发行的组件，OpenAtelier 只接管主对话交来的那种 |
| 0329-G8 | `packages/experimental/liveshare/tests/viewer-session-plugin.client.spec.ts` | 共享查看器的只读输入框保持可见，补齐 0332 新增的状态 |
| 0329-G7 | `packages/api/terminal-controller/src/terminal.ts` | 等窗口报过尺寸再往提示符填命令，避免换行残影 |
| 0329-G7 | `packages/api/terminal-controller/src/client/model.ts` | 预填时初次量到默认尺寸也要通知终端 |
| 0329-G7 | `packages/api/terminal-controller/tests/prefill.spec.ts` | 测试窗口报告预填时的终端尺寸 |
| 0329-G6 | `packages/client/ui-conversation/tests/composer-history.client.spec.ts` | 输入历史的按键测试明确没有刚答完请求 |
| 0329-G5 | `packages/client/ui-conversation/src/client/skeleton/use-request-focus.ts` | 下张请求或换输入框时清掉上次交接的输入监听和计时 |
| 0329-G4 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 回答后紧接的第二次回车不发送草稿 |
| 0329-G4 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 输入框按光标交接状态决定能否用回车发送 |
| 0329-G4 | `packages/client/ui-conversation/src/client/skeleton/use-request-focus.ts` | 光标回来后短暂保护草稿，再输入即解除 |
| 0329-G4 | `packages/client/ui-conversation/tests/request-focus.client.spec.tsx` | 验证交接期限和继续输入 |
| 0329-G4 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 当前对话允许归档才接归档键 |
| 0329-G4 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | 没有归档权限时不接键 |
| 0329-G2 | `packages/api/session-controller/src/client/sessions/sources.ts` | 别处的对话由它自己的来源归档 |
| 0329-G2 | `packages/api/session-controller/src/client/sessions/service.ts` | 按归属找归档的地方 |
| 0329-G2 | `packages/client/ui-workspace/src/client/navigation.ts` | 归档和取消归档按对话的归属走 |
| 0329-G2 | `packages/client/ui-workspace/src/client/index.ts` | 别处正在跑的先问再归档，归档失败要说 |
| 0329-G2 | `packages/client/ui-workspace/src/client/contract/slots.ts` | 归档失败的提示 |
| 0329-G2 | `packages/client/ui-workspace/src/client/toast/register.ts` | 归档失败的提示 |
| 0329-G2 | `packages/client/ui-workspace/src/client/locales.ts` | 归档失败的提示，八种语言 |
| 0329-G2 | `packages/client/ui-workspace/tests/apply.client.spec.ts` | 别处的对话归到别处，正在跑的先问，失败要说 |
| 0329-G1 | `packages/client/ui-conversation/src/client/skeleton/use-request-focus.ts` | 请求走了把光标还给输入框，填空题能答了自动落光标 |
| 0329-G1 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 请求能答时把光标放进它的填空 |
| 0329-G1 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 请求走了接回光标 |
| 0329-G1 | `packages/client/ui-conversation/tests/request-focus.client.spec.tsx` | 光标去哪、还给谁，不抢别处的 |
| 0329-G1 | `packages/client/ui-user-questions/src/client/QuestionComposer.tsx` | 标明要填的那一格，由对话决定要不要放光标 |
| 0332-D1 | `packages/api/session-controller/src/client/contract/session.ts` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/api/session-controller/src/client/contract/snapshot.ts` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/client/ui-conversation/src/client/contract/input.ts` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0329-R2 | `apps/desktop-host/package.json` | 装上合并请求的主机包和 forge 查、写的三个包 |
| 0329-R2 | `apps/desktop/scripts/prepare-package-set.ts` | 打包带上合并请求的主机包 |
| 0329-R2 | `scripts/verify-default-product-isolation.ts` | 合并请求卡要用 forge 查和合并，主人定过规矩冲突按我们的来，所以点名放行 forge 三个包和它们的可选依赖 forge-session；实验包里其他的、forge 的界面包照旧拦 |
| 0329-R2 | `scripts/gen-cordis-catalog.ts` | 登记合并请求服务的说明在哪 |
| 0329-R2 | `scripts/verify-package-readme-model-experience.ts` | 登记合并请求包不碰模型输入 |
| 0329-R2 | `tsconfig.base.json` | 合并请求包的类型路径 |
| 0329-R2 | `tsconfig.host.json` | 合并请求包进主机类型检查 |
| 0328-E11 | `packages/client/ui-chat/src/client/chat/MessageItem.module.css` | 用户消息那一行开三个样式变量（对齐、最宽、要不要操作行），子 agent 只读卡里“主对话交给它的事”才能整宽排 |
| 0328-E4 | `packages/client/ui-chat/src/chat-settings.ts` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/src/client/apply.ts` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/src/client/conversation-nodes/README.i18n.yaml` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/src/client/conversation-nodes/README.md` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/src/client/conversation-nodes/README.zh.md` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/src/client/transcript-view.ts` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/tests/chat-apply.client.spec.tsx` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E4 | `packages/client/ui-chat/tests/transcript-view-policy.client.spec.ts` | 桌面版没选过「工作步骤展示」时也用「详细」：正在跑的那一轮一步一行平铺，做完再收起；两端同一个默认 |
| 0328-E3 | `docs/subsystems/slots.md` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E3 | `docs/subsystems/slots.zh.md` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E3 | `packages/client/ui-chat/src/client/chat/TurnTailNodeView.tsx` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E3 | `packages/client/ui-chat/src/client/chat/TurnUsagePanel.tsx` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E3 | `packages/client/ui-chat/src/client/chat/register-node-renderers.ts` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E3 | `packages/client/ui-chat/src/client/contract/slots.ts` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E3 | `packages/client/ui-chat/src/client/index.ts` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E2 | `apps/web/tests/expected/todo-row/parallel-plan.expected.txt` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `apps/web/tests/queue-actions.e2e.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `apps/web/tests/todo-row.expected.client.e2e.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/bundle/web-app/cordis.patch.yml` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-conversation/src/client/apply.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-conversation/src/client/locales.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-conversation/tests/composer-seat-styles.client.spec.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/README.i18n.yaml` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/README.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/README.zh.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/package.json` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/activation-source.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/controls.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/index.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/locales.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/tests/browser-plugin.client.spec.tsx` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-theme/tests/elevation-styles.client.spec.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-theme/tests/scrollbar-styles.client.spec.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-tool/src/client/index.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-tool/tests/assembly-surfaces.client.spec.tsx` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/experimental/client-ui-sidechat/README.i18n.yaml` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/experimental/client-ui-sidechat/README.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/experimental/client-ui-sidechat/README.zh.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `snapshots/web/queue-actions/layout.expected.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-G17 | `packages/client/ui-approval/src/client/contract/slots.ts` | 要改文件的批准请求也标明要占地方 |
| 0328-G17 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 有警告或有改动时占地方，光一条命令不占 |
| 0328-G16 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 新对话上面的留白先缩，等用户处理的那块后缩 |
| 0328-G14 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 矮到不留输入框的卡里，请求卡用满宽度，档位名写得下 |
| 0328-G14 | `packages/client/ui-user-questions/src/client/QuestionComposer.module.css` | 提问卡同上 |
| 0328-G12 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 请求刚换张时按下不选中文字，免得随后点按钮时渲染进程崩掉 |
| 0328-G12 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 刚换张时按下被拦住，输入框照常 |
| 0328-G11 | `packages/client/ui-schedule/src/client/ScheduleTaskTab.tsx` | 任务详情抽成可以放进别处的一块，右侧栏页签和画布卡共用 |
| 0328-G11 | `packages/client/ui-schedule/src/client/index.ts` | 登记任务详情的工厂插槽 schedule.task |
| 0328-G10 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 批准卡比输入框两边各缩一点，离输入框近一点 |
| 0328-G10 | `packages/client/ui-user-questions/src/client/PlanReviewPanel.module.css` | 计划卡同上 |
| 0328-G10 | `packages/client/ui-user-questions/src/client/QuestionComposer.module.css` | 提问卡同上 |
| 0328-G9 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 新对话里等用户处理的那块按剩下的高度收缩，按钮不被切掉 |
| 0328-G8 | `packages/client/ui-approval/src/client/contract/slots.ts` | 带警告的批准请求标明要占地方 |
| 0328-G8 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 写明顶替上一张的请求先不收回答 |
| 0328-G8 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 请求换张时先锁住，要占地方的告诉样式 |
| 0328-G8 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 锁住时画淡，矮的对话里带警告的请求占用输入框位置 |
| 0328-G8 | `packages/client/ui-session/src/client/index.ts` | 等用户处理的事可以标明在矮的对话里不留输入框 |
| 0328-G8 | `scripts/gen-client-catalog.ts` | 计划那行登记进工具视图后，单条目录上限改成 139 行 |
| 0328-G8 | `packages/client/ui-conversation/src/client/skeleton/use-request-handover.ts` | 刚顶替上一张的请求半秒内不收回答 |
| 0328-G8 | `packages/client/ui-conversation/tests/request-handover.client.spec.tsx` | 连点两下不答下一张，单独出现的不等 |
| 0328-G7 | `packages/client/ui-chat/src/client/chat/ChatFlow.tsx` | 把对话交给停下等用户那一行 |
| 0328-G7 | `packages/client/ui-chat/src/client/chat/RunningStatus.tsx` | 停下等用户那一行也画所用 CLI 的标 |
| 0328-G7 | `packages/client/ui-chat/tests/running-status.client.spec.tsx` | 等待行带对话 |
| 0328-G6 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 拒绝按钮跟跳过一样 |
| 0328-G6 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 拒绝按钮指着也不变红，红只留给危险的事 |
| 0328-G6 | `packages/client/ui-chat/src/client/chat/MessageItem.module.css` | 失败行里的按钮照稿子的小按钮 |
| 0328-G6 | `packages/client/ui-primitives/src/client/FlowDivider.module.css` | 分隔行里的按钮照稿子的小按钮 |
| 0328-G4 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 矮的地方也留标题 |
| 0328-G4 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 停下等用户那一行跟正在跑的那一行同一个位置 |
| 0328-G4 | `packages/client/ui-chat/src/client/chat/RunningStatus.tsx` | 停下等用户那一行跟正在跑的那一行同一个位置 |
| 0328-G4 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 有没有请求等着写在座位上 |
| 0328-G4 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 没有请求时输入框不被藏起来 |
| 0328-G4 | `packages/client/ui-user-questions/src/client/QuestionComposer.module.css` | 矮的地方收间距 |
| 0328-G3 | `packages/client/ui-chat/src/client/chat/MessageItem.module.css` | 分叉行的样式挪到公用的分隔行 |
| 0328-G3 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 分叉那行用公用的分隔行，能带打开原来的 |
| 0328-G3 | `packages/client/ui-chat/src/client/chat/TurnTailNodeView.tsx` | 你停下的那一轮末尾写一行 |
| 0328-G3 | `packages/client/ui-chat/src/client/chat/register-node-renderers.ts` | 登记继承历史的操作位 |
| 0328-G3 | `packages/client/ui-chat/src/client/contract/slots.ts` | 继承的历史下面留操作位 |
| 0328-G3 | `packages/client/ui-chat/src/client/locale.ts` | 你停下了，用时多久 |
| 0328-G3 | `packages/client/ui-chat/tests/chat-apply.client.spec.tsx` | 核对分隔行 |
| 0328-G3 | `packages/client/ui-chat/tests/chat-font-axis-styles.client.spec.ts` | 核对分隔行 |
| 0328-G3 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 核对分隔行 |
| 0328-G3 | `packages/client/ui-primitives/src/client/index.ts` | 导出分隔行 |
| 0328-G3 | `packages/client/ui-primitives/src/client/FlowDivider.module.css` | 对话里横贯的一行分隔，图标、一句话、可点的操作 |
| 0328-G3 | `packages/client/ui-primitives/src/client/FlowDivider.tsx` | 对话里横贯的一行分隔，图标、一句话、可点的操作 |
| 0328-G2 | `packages/client/ui-chat/src/client/chat/MessageItem.module.css` | 失败行里操作的样子 |
| 0328-G2 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 最后一次失败才给操作；用量到上限、对话太长用橙色，不算出错 |
| 0328-G2 | `packages/client/ui-chat/src/client/chat/register-node-renderers.ts` | 登记失败行和截断行的操作位 |
| 0328-G2 | `packages/client/ui-chat/src/client/contract/slots.ts` | 失败行和截断行给别的插件留操作位 |
| 0328-G2 | `packages/client/ui-chat/src/client/locale.ts` | 失败、上限、截断的话改得好懂 |
| 0328-G2 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 核对操作只在最后一次失败、没在跑时出现 |
| 0328-G1 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 头条换蓝，右边写还有几个 |
| 0328-G1 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 换成选中页签的蓝，矮的地方先收内容 |
| 0328-G1 | `packages/client/ui-approval/src/client/ApprovalPanel.tsx` | 批准卡移到输入框上方，带还有几个 |
| 0328-G1 | `packages/client/ui-approval/src/client/contract/slots.ts` | 批准卡移到输入框上方，带还有几个 |
| 0328-G1 | `packages/client/ui-approval/src/client/index.ts` | 批准卡移到输入框上方，带还有几个 |
| 0328-G1 | `packages/client/ui-approval/src/client/locales.ts` | 批准卡移到输入框上方，带还有几个 |
| 0328-G1 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对还有几个 |
| 0328-G1 | `packages/client/ui-chat/src/client/chat/ChatFlow.tsx` | 停下等用户时换掉正在跑的那一行 |
| 0328-G1 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 停下等用户那一行的样式 |
| 0328-G1 | `packages/client/ui-chat/src/client/chat/RunningStatus.tsx` | 停下等用户时那一行的样子 |
| 0328-G1 | `packages/client/ui-chat/src/client/locale.ts` | 等你在下面处理、回答 |
| 0328-G1 | `packages/client/ui-chat/tests/running-status.client.spec.tsx` | 核对停下等用户那一行 |
| 0328-G1 | `packages/client/ui-conversation/src/client/apply.ts` | 登记输入框上方的请求位 |
| 0328-G1 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 新增输入框上方的请求位 |
| 0328-G1 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 请求放在输入框上方，输入框留着 |
| 0328-G1 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 请求和输入框一起放不下时谁让位 |
| 0328-G1 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 请求在输入框上方；有请求等着时不插话 |
| 0328-G1 | `packages/client/ui-session/src/client/index.ts` | 等你处理的事按来的先后一张一张出，正看着的不被后来的顶掉，并给出还有几个 |
| 0328-G1 | `packages/client/ui-session/tests/ui-session.client.spec.ts` | 核对先后、用户点名要看的先出、个数 |
| 0328-G1 | `packages/client/ui-theme/src/styles/design-platform.css` | 等你处理的卡自己的一组颜色变量 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/PlanReviewPanel.module.css` | 计划卡用同一组蓝 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/PlanReviewPanel.tsx` | 计划卡用同一组蓝 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/QuestionComposer.module.css` | 提问卡移到输入框上方、蓝边；密钥输入时不显示、不进草稿存储 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/QuestionComposer.tsx` | 提问卡移到输入框上方、蓝边；密钥输入时不显示、不进草稿存储 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/contract/slots.ts` | 提问卡移到输入框上方；密钥问题单独标出 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/index.ts` | 提问卡移到输入框上方；密钥问题单独标出 |
| 0328-G1 | `packages/client/ui-user-questions/src/client/locales.ts` | 提问卡移到输入框上方；密钥问题单独标出 |
| 0328-G1 | `packages/client/ui-user-questions/tests/browser-plugin.client.spec.ts` | 密钥不落盘、不回到输入框 |
| 0328-G1 | `packages/client/ui-user-questions/tests/plan-review-panel.client.spec.tsx` | 计划卡圆点颜色 |
| 0328-G1 | `packages/client/ui-user-questions/tests/user-questions-composer.client.spec.tsx` | 密钥不落盘、不回到输入框 |
| 0328-E1 | `apps/web/tests/expected/steer-all/mid-steer.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `apps/web/tests/live-interactions.e2e.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `apps/web/tests/reasoning-preview.e2e.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `apps/web/tests/snapshots/streaming-fence-highlight/mid-stream.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `apps/web/tests/turn-tail-actions.e2e.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/README.i18n.yaml` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/README.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/README.zh.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/chat/ChatFlow.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/chat/RunningStatus.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/conversation-nodes/README.i18n.yaml` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/conversation-nodes/README.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/conversation-nodes/README.zh.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/locale.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/tests/running-status.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/tests/turn-trigger.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-conversation/src/client/locales.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-conversation/tests/input-matrix.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-conversation/tests/input-scenarios.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-primitives/README.i18n.yaml` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-primitives/README.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-primitives/README.zh.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-primitives/src/client/AgentMark.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-primitives/src/client/index.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-primitives/tests/agent-mark.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-subagent/src/client/locales.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-subagent/tests/conversation-ui.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-tool/src/client/tool/toolviews/details-row.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-tool/tests/details-models.client.spec.ts` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-tool/tests/todo-row.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/live-interactions/loading.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/live-interactions/running-draft.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/queue-actions/collapsed.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/queue-actions/editing.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/queue-actions/layout.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/queue-actions/sending.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/queue-actions/ui.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/queued-image/queued.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/steering/mid-steer.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/subagent-interrupt/image-queue.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/subagent-interrupt/offline-composer.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `snapshots/web/turn-tail-actions/running.expected.md` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0327-DL1 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 对话中的行列位置、行内文件与本地开发链接 |
| 0327-DL1 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 命令输出的报错位置交给文件链接 |
| 0327-DL1 | `packages/client/ui-primitives/tests/markdown.client.spec.tsx` | 检查链接携带的路径和行号 |
| 0327-DL5 | `packages/client/ui-plan/src/client/PlanPreview.tsx` | 共享计划文档阅读器 |
| 0327-DL5 | `packages/client/ui-plan/src/client/index.ts` | 登记计划预览工厂 |
| 0327-DL5 | `packages/client/ui-plan/tests/browser-plugin.client.spec.ts` | 验证工厂登记 |
| 0327-DL5 | `packages/client/ui-approval/src/client/contract/slots.ts` | 由请求者指定打开完整文档的动作 |
| 0327-DL5 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 短计划也能从审批里打开 |
| 0327-DL5 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 打开文档不作答 |
| 0327-DL4 | `packages/client/ui-tool/src/client/contract/slots.ts` | 对外声明命令菜单目标 |
| 0327-DL4 | `packages/client/ui-tool/tests/terminal-card.client.spec.tsx` | 独立渲染命令行补齐菜单注入 |
| 0327-DL4 | `packages/client/ui-tool/tests/coverage-tails.client.spec.tsx` | 命令行独立渲染提供菜单钩子 |
| 0327-DL4 | `packages/client/ui-tool/src/client/tool/toolviews/bash-sample.tsx` | 命令行右键提供会话、工作目录和原始命令 |
| 0327-DL4 | `packages/client/ui-tool/tests/toolview-slot.client.spec.tsx` | 核对命令菜单上下文 |
| 0307-D1 | `packages/api/workspace-controller/src/index.ts` | 校验产品目录名，默认 deepseek-harness |
| 0307-D1 | `packages/api/workspace-controller/src/default-directory.ts` | 按产品目录名拼出首个工作区路径 |
| 0307-D1 | `packages/api/workspace-controller/src/default-workspace.ts` | 说明默认工作区的父目录 |
| 0307-D1 | `packages/api/workspace-controller/tests/default-directory.host.spec.ts` | 核对各平台文稿目录解析 |
| 0307-D1 | `packages/api/workspace-controller/tests/workspace-controller.host.spec.ts` | 核对默认目录、自定义目录和非法路径 |
| 0307-D1 | `packages/api/workspace-controller/README.md` | 说明产品目录选项 |
| 0307-D1 | `packages/api/workspace-controller/README.zh.md` | 说明产品目录选项 |
| 0307-D1 | `packages/api/workspace-controller/README.i18n.yaml` | 同步产品目录说明的翻译记录 |
| 0307-D2 | `packages/experimental/webworker-packer/tests/image-loadable.spec.ts` | 识别启动环境契约并验证镜像可加载 |
| 0307-D2 | `scripts/package-dependency-policy.ts` | 声明纯函数 telemetryDisabledAtLaunch 的工作区依赖分类 |
| 0307-D2 | `snapshots/sdk/command-identity/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/cua-run-code/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/desktop-context/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/desktop-ptc-context-scoped/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/desktop-ptc-context/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/goal-rounds/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/manual-compact/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/permission-switch/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/plan-review/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/preset-session-resume/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/sdk.snapshot.ts` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/serial-created/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/session-title-stability/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/subagent-dsh-sdk-diagnostic/notifications.expected.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/subagent-dsh-sdk-diagnostic/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/team-default-enabled/session.1.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/team-default-enabled/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/team-session-mode/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/text-turn/notifications.expected.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `snapshots/sdk/text-turn/session.v4.jsonl` | 在禁发快照下断言没有上传回执，同步 SDK 事件顺序及序号 |
| 0307-D2 | `apps/cli/src/profile-boot.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/boot/remote-config/package.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/boot/remote-config/src/controller.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/boot/remote-config/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/boot/remote-config/tests/loader.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/boot/remote-config/tsconfig.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/client/product-analytics/package.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/client/product-analytics/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/client/product-analytics/tests/collection.host.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/client/product-analytics/tsconfig.host.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/host/product-telemetry-otel/package.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/host/product-telemetry-otel/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/host/product-telemetry-otel/tests/telemetry.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/host/product-telemetry-otel/tsconfig.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/llm-deepseek/src/adapter.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/llm-deepseek/src/host.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/llm-deepseek/src/types.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/llm-deepseek/tests/runtime.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/plugin-package-inventory-deepseek/package.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/plugin-package-inventory-deepseek/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/plugin-package-inventory-deepseek/tests/inventory.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/llm/plugin-package-inventory-deepseek/tsconfig.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-log-deepseek/package.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-log-deepseek/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-log-deepseek/tests/subagent-headers.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-telemetry-otel/package.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-telemetry-otel/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-telemetry-otel/tests/otel.spec.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/session/session-telemetry-otel/tsconfig.json` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/util/launch-environment/src/index.ts` | 内置发送路径读取启动快照 |
| 0307-D2 | `packages/util/launch-environment/tests/launch-environment.spec.ts` | 内置发送路径读取启动快照 |
| 0311-D27 | `packages/util/atomic-write/src/index.ts` | 锁可以选记持有者的启动时间，PID 被别的进程占用时也能接管；不选的调用方不变 |
| 0311-D27 | `packages/util/atomic-write/tests/atomic-write.spec.ts` | 上一条的用例 |
| 0311-D27 | `packages/util/atomic-write/README.md` | 写明上一条的用法 |
| 0311-D27 | `packages/util/atomic-write/README.zh.md` | 写明上一条的用法 |
| 0311-D27 | `packages/util/atomic-write/README.i18n.yaml` | 中英说明的配对记录 |
| 0311-D28 | `packages/workspace/workspace/src/index.ts` | 插件入口只留加载器要读的导出，可中断活动登记表改从子路径取，入口只导出它的类型 |
| 0311-D28 | `packages/workspace/workspace/package.json` | 加 `./interruptible-activity` 子路径 |
| 0311-D28 | `apps/desktop-host/tests/quit-inspection.spec.ts` | 改从子路径取登记表 |
| 0311-D28 | `apps/desktop/tests/host-update-tasks.spec.ts` | 改从子路径取登记表 |
| 0311-D28 | `tsconfig.base.json` | 登记上面那个子路径和 `@openatelier/paseo-runtime/supplier-names` 的源码路径 |
| 0311-D28 | `tsconfig.host.json` | 私有守护进程编译的那份插件源码放进 Host 编译面，类型和弃用检查才看得到它 |
| 0311-D35 | `tsconfig.base.json` | 设置读取的子路径从 Paseo 适配挪到 agent 目录，加读插件包的子路径 |
| 0311-D35 | `scripts/gen-cordis-catalog.ts` | 登记会话带的扩展两个服务归目录包的说明管 |
| 0311-D35 | `scripts/gen-cordis-catalog-partition.spec.ts` | 同上，核对说明里写了它们 |
| 0311-D30 | `tsconfig.base.json` | 登记各家模块共用的解析件 `@openatelier/agent-directory-paseo/parsing` 的源码路径 |
| 0307-D2 | `apps/cli/tests/resolved-profile-boot.spec.ts` | 启动夹具从快照传入遥测开关 |
| 0307-D4 | `apps/desktop/src/client/WelcomePage.tsx` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/src/locale.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/locale.spec.ts` | 八种语言的欢迎页与启动错误产品名 |
| 0307-D4 | `apps/desktop/src/main.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/src/preload-welcome.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/src/welcome-api.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/src/welcome-backend.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/src/welcome-window.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/main-startup.spec.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/welcome-flow.e2e.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/welcome-host.spec.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/welcome-renderer.client.spec.tsx` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/welcome-startup.spec.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `apps/desktop/tests/welcome-window.spec.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4 | `packages/mcp/mcp-client/src/oauth.ts` | 产品文案、欢迎页及账号能力开关 |
| 0307-D4W | `packages/client/ui-settings-web-search/src/client/WebSearchCard.tsx` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/client/ui-settings-web-search/src/client/index.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/client/ui-settings-web-search/src/client/locales.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/client/ui-settings-web-search/src/client/web-search-card-controller.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/client/ui-settings-web-search/tests/card.client.spec.tsx` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/client/ui-settings-web-search/tests/controller.client.spec.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-deepseek-api/src/fetch.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-deepseek-api/src/index.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-deepseek-api/src/search.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-deepseek-api/tests/credential-resolution.spec.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-search-deepseek/src/index.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-search-deepseek/src/provider.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D4W | `packages/web/web-search-deepseek/tests/settings.spec.ts` | 网页计费菜单和缺凭据提示跟随账号能力 |
| 0307-D5 | `packages/client/locale/src/client/index.ts` | 为词条提供单个部署方的替换和整句规则 |
| 0307-D5 | `packages/client/locale/tests/locale.client.spec.ts` | 核对回退、参数插值、重复注册和卸载 |
| 0307-D5 | `packages/client/locale/README.md` | 说明规则注册和查找顺序 |
| 0307-D5 | `packages/client/locale/README.zh.md` | 说明规则注册和查找顺序 |
| 0307-D5 | `packages/client/locale/README.i18n.yaml` | 同步词条规则翻译记录 |
| 0307-D7 | `apps/desktop/tests/pack-local-packages.spec.ts` | 打包夹具按渠道校验产品名与窗口标题 |
| 0307-D7 | `scripts/client-build-environment.ts` | 本地构建保留可选的标题和产品名 |
| 0307-D7 | `scripts/no-nested-ternary.baseline.json` | 移除构建环境中已消除的嵌套条件例外 |
| 0307-D7 | `scripts/client-build-environment.client.spec.ts` | 验证本地默认值、独立覆盖和构建记录一致性 |
| 0307-D7 | `apps/desktop/scripts/local-client-branding.ts` | 从渠道身份计算客户端标题和产品名 |
| 0307-D7 | `apps/desktop/scripts/package-target.ts` | 向无签名构建传入渠道标题和产品名 |
| 0307-D7 | `apps/desktop/scripts/pack-local-packages.ts` | 打包前按渠道复核构建记录 |
| 0307-D7 | `apps/desktop/tests/package-target-stages.spec.ts` | 验证各渠道构建及打包阶段的公开值 |
| 0307-D7 | `docs/development.md` | 说明本地构建接收的品牌字段 |
| 0307-D7 | `docs/development.zh.md` | 说明本地构建接收的品牌字段 |
| 0307-D7 | `docs/development.i18n.yaml` | 同步本地构建说明翻译记录 |
| 0307-D6 | `apps/cli/src/profile-boot.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `packages/boot/app-boot/src/profile-context.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `packages/boot/app-boot/src/profile.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `packages/boot/app-boot/tests/profile.spec.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `packages/core/system-prompt/src/index.ts` | 桌面组合和启动身份检查 |
| 0307-D3 | `packages/llm/llm/src/index.ts` | 在模型运行时挂载时验证请求身份，CLI 不引入插件根入口 |
| 0307-D3 | `apps/cli/src/profile-boot.ts` | 启动方未指定后缀时才使用 profile |
| 0307-D3 | `apps/cli/tests/resolved-profile-boot.spec.ts` | 检查插件加载前的模型请求后缀 |
| 0307-D3 | `packages/llm/llm/src/attribution.ts` | 独立校验并拼接模型请求的公开身份 |
| 0307-D3 | `packages/llm/llm/tests/attribution.spec.ts` | 验证请求头默认值、覆盖、非法值和兼容版本 |
| 0307-D3 | `packages/llm/llm-deepseek/tests/listing.spec.ts` | 验证本地模型列表服务收到的请求头 |
| 0307-D3 | `packages/llm/llm/README.md` | 说明请求头选项和适用范围 |
| 0307-D3 | `packages/llm/llm/README.zh.md` | 说明请求头选项和适用范围 |
| 0307-D3 | `packages/llm/llm/README.i18n.yaml` | 同步请求头选项翻译记录 |
| 0307-D3 | `docs/deepseek-llm-api-wire-extensions.md` | 区分发送的请求头与内部版本 |
| 0307-D3 | `docs/deepseek-llm-api-wire-extensions.zh.md` | 区分发送的请求头与内部版本 |
| 0307-D3 | `docs/deepseek-llm-api-wire-extensions.i18n.yaml` | 同步协议说明翻译记录 |
| 0307-D3 | `docs/subsystems/llm-streaming.md` | 说明部署方身份校验与优先级 |
| 0307-D3 | `docs/subsystems/llm-streaming.zh.md` | 说明部署方身份校验与优先级 |
| 0307-D3 | `docs/subsystems/llm-streaming.i18n.yaml` | 同步模型请求说明翻译记录 |
| 0308-D8 | `apps/desktop/src/main.ts` | 允许部署方通过 DSH_DESKTOP_STARTUP_WELCOME 关闭启动欢迎窗，保留 Host 就绪和偏好初始化 |
| 0308-D8 | `apps/desktop/tests/main-startup.spec.ts` | 验证无钥匙直达工作区、取消退出、主题语言和设置入口，保留默认欢迎流程对照 |
| 0309-D9 | `scripts/client-build-environment.ts` | 允许客户端单独指定展示用的 DSH_CLIENT_PRODUCT_VERSION，保留内核版本 |
| 0309-D9 | `scripts/build.ts` | 把桌面构建号传给客户端构建配置 |
| 0309-D9 | `scripts/client-build-environment.client.spec.ts` | 验证本地和正式构建的版本来源与产物记录 |
| 0309-D9 | `packages/client/ui-settings-general/src/client/CurrentVersionRow.tsx` | 设置优先显示产品版本，未指定时沿用客户端版本 |
| 0309-D9 | `packages/client/ui-settings-general/tests/components.client.spec.tsx` | 验证设置的产品版本与内核版本可以不同 |
| 0309-D9 | `packages/client/ui-sidebar/src/client/SidebarRoot.tsx` | 本地构建徽标使用产品版本并保留提交后缀 |
| 0309-D9 | `packages/client/ui-sidebar/tests/sidebar-root.client.spec.tsx` | 验证徽标的版本选择和提交后缀 |
| 0311-D1 | `packages/workspace/workspace/src/types.ts` | 声明活动登记和停止结果，撤销句柄可接收本代销毁确认 |
| 0311-D1 | `packages/workspace/workspace/src/interruptible-activity.ts` | 按登记代次冻结和逆序停止，拒绝逾期确认，撤销后解冻失败须由所有者确认销毁 |
| 0311-D21 | `packages/workspace/workspace/src/interruptible-activity.ts` | 内置错误按错误类型规则写明理由 |
| 0311-D1 | `packages/workspace/workspace/src/index.ts` | 工作区注册表提供活动登记表并导出类型 |
| 0311-D1 | `packages/workspace/workspace/tests/interruptible-activity.spec.ts` | 验证登记变化、逆序停止、截止、解冻重试和销毁确认的代次隔离 |
| 0311-D1 | `packages/workspace/workspace/README.md` | 说明活动登记、复查、解冻重试、销毁确认和关停截止 |
| 0311-D1 | `packages/workspace/workspace/README.zh.md` | 说明活动登记、复查、解冻重试、销毁确认和关停截止 |
| 0311-D1 | `packages/workspace/workspace/README.i18n.yaml` | 同步登记和销毁责任移交的双语记录 |
| 0311-D1 | `apps/desktop-host/src/update-tasks.ts` | 按时限冻结复查，拒绝忙、未知或失效的锁，解锁失败后仅在全部恢复或确认销毁时恢复准入 |
| 0311-D21 | `apps/desktop-host/src/update-tasks.ts` | 内置错误按错误类型规则写明理由 |
| 0311-D1 | `apps/desktop-host/src/quit-inspection.ts` | 限时检查可打断活动，同一份会话清单核对提醒 |
| 0311-D21 | `apps/desktop-host/src/quit-inspection.ts` | 内置错误按错误类型规则写明理由 |
| 0311-D1 | `apps/desktop-host/src/authentication.ts` | 显式关停按锁状态决定更新或退出，只有认证终止或断连才触发销毁 |
| 0311-D1 | `apps/desktop-host/src/index.ts` | 经认证通道统一分派关停原因，校验更新动作并拒绝未停净更新的确认 |
| 0311-D1 | `apps/desktop-host/tests/quit-inspection.spec.ts` | 验证退出检查计入忙和未知的活动，限制无应答请求的生命周期 |
| 0311-D1 | `apps/desktop/tests/host-update-tasks.spec.ts` | 验证认证与关停顺序、锁代次、解冻重试和撤销来源销毁后重新加锁 |
| 0311-D1 | `apps/desktop/tests/fixtures/host-update-qualification.mjs` | 适配更新准入的新接口 |
| 0311-D4 | `packages/typert/generator/src/cordis-catalog.ts` | 目录按每个服务和事件的声明来源选取类型，区分跨编译面引用、命名空间与泛型形参，歧义标记未解析，逐项登记同名引用的来源或排除决定，输出遵守箭头函数的参数括号规则 |
| 0311-D4 | `packages/typert/generator/tests/cordis-catalog-runtime-types.spec.ts` | 覆盖同名来源、文本误收、跨编译面、歧义、声明与方法的泛型形参和命名空间成员 |
| 0311-D4 | `packages/extensions/cordis-client-runner/tests/api-catalog.client.spec.ts` | 实查 sessions 与 uiWorkspace 的队列消息类型来自 DSH LLM |
| 0311-D4 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 客户端目录生成物，@deepseek-ai/dsh-llm / MessageId → sessions、uiWorkspace。@deepseek-ai/dsh-llm / TextBlock → sessions、uiWorkspace，补全 ConnectionHandle、ConnectionInteractions、Session 的来源 |
| 0311-D4 | `scripts/slot-walk.ts` | 沿插槽所有者的导入和转导出找同名字段类型，区分值声明和类型声明，导入别名按声明原名登记 |
| 0311-D4 | `scripts/gen-client-catalog.ts` | 在插槽引用列表中保留来源可确定的同名类型 |
| 0311-D4 | `scripts/slot-walk.spec.ts` | 验证两包同名、转导出、同名函数、形参遮蔽、别名、索引外声明和可见来源冲突 |
| 0311-D4 | `scripts/gen-client-catalog.spec.ts` | 核对聊天助手与用户操作插槽均引用 MessageId |
| 0310-D1 | `packages/account/deepseek-chat-import/package.json` | 依赖 ui-session（会话界面登记） |
| 0310-D1 | `packages/account/deepseek-chat-import/src/client/ImportSessions.tsx` | 默认工作区改读命令对象 |
| 0310-D1 | `packages/account/deepseek-chat-import/src/client/mount.ts` | 注入 uiSession，给导入对话框命令对象 |
| 0310-D1 | `packages/account/deepseek-chat-import/tests/import-sessions.client.spec.tsx` | 夹具改用会话界面登记 |
| 0310-D1 | `packages/account/deepseek-chat-import/tests/mount.client.spec.ts` | 夹具提供 uiSession |
| 0310-D1 | `packages/account/deepseek-chat-import/tsconfig.client.json` | 依赖 ui-session（会话界面登记） |
| 0310-D1 | `packages/client/ui-agent-preset/src/client/AgentPresetComposerSeat.tsx` | 输入框预设按 shown 判断 |
| 0310-D1 | `packages/client/ui-agent-preset/src/client/AgentPresetSeat.tsx` | 新会话预设按 shown 判断 |
| 0310-D1 | `packages/client/ui-agent-preset/src/client/index.ts` | 座位按 shown 判断；设置里的动作改读命令对象 |
| 0310-D1 | `packages/client/ui-agent-preset/tests/apply.client.spec.ts` | 整页界面替身；inject 断言加 uiSession |
| 0310-D1 | `packages/client/ui-agent-preset/tests/components.client.spec.tsx` | 夹具从 mainView 换成 shown |
| 0310-D1 | `packages/client/ui-attachment/README.i18n.yaml` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-attachment/README.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-attachment/README.zh.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-attachment/package.json` | 依赖 ui-session（会话界面登记） |
| 0310-D1 | `packages/client/ui-attachment/src/client/ComposerAttachments.tsx` | 附件区接收元素交给拖放归属判断 |
| 0310-D1 | `packages/client/ui-attachment/src/client/drop-events.ts` | 外部文件只进落点那一处；不归自己的照样挡住浏览器打开 |
| 0310-D1 | `packages/client/ui-attachment/src/client/index.ts` | 注入 uiSession，给附件区 claimsDrop |
| 0310-D1 | `packages/client/ui-attachment/tests/composer-attachments.client.spec.tsx` | 新增多个输入框的拖放归属测试 |
| 0310-D1 | `packages/client/ui-attachment/tests/plugin.client.spec.ts` | inject 断言加 uiSession；核 claimsDrop 转到 surfaces |
| 0310-D1 | `packages/client/ui-attachment/tsconfig.json` | 依赖 ui-session（会话界面登记） |
| 0310-D1 | `packages/client/ui-conversation/README.i18n.yaml` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-conversation/README.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-conversation/README.zh.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-conversation/src/client/apply.ts` | 对话正文工厂和两个子插座脱离 main 登记 |
| 0310-D1 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 工厂输入加 surface，注入加 registerSurface |
| 0310-D1 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 工厂根元素登记会话界面 |
| 0310-D1 | `packages/client/ui-conversation/tests/apply-wiring.client.spec.tsx` | 新增没有 main 时正文工厂照样在 |
| 0310-D1 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 注入 registerSurface；新增整页和嵌入的登记测试 |
| 0310-D1 | `packages/client/ui-open-in-app/src/client/index.ts` | ⌥⌘O 改读命令对象 |
| 0310-D1 | `packages/client/ui-open-in-app/tests/browser-plugin.client.spec.ts` | 夹具改用会话界面；inject 断言加 uiSession |
| 0310-D1 | `packages/client/ui-session-status/README.i18n.yaml` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-session-status/README.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-session-status/README.zh.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-session-status/src/client/acknowledge.ts` | 正在看改读 uiSession.surfaces.viewing |
| 0310-D1 | `packages/client/ui-session-status/src/client/index.ts` | 正在看改读 uiSession.surfaces.viewing |
| 0310-D1 | `packages/client/ui-session-status/src/client/model.ts` | 正在看改读 uiSession.surfaces.viewing |
| 0310-D1 | `packages/client/ui-session-status/src/client/read.ts` | 正在看改读 uiSession.surfaces.viewing |
| 0310-D1 | `packages/client/ui-session-status/src/client/status.ts` | 正在看改读 uiSession.surfaces.viewing |
| 0310-D1 | `packages/client/ui-session-status/tests/access.client.spec.ts` | 正在看替身改成 viewing |
| 0310-D1 | `packages/client/ui-session-status/tests/acknowledge.client.spec.ts` | 正在看替身改成 viewing；新增宿主报告隐藏时不确认已读、显示后才确认 |
| 0310-D1 | `packages/client/ui-session-status/tests/status-view.client.spec.ts` | 未读改读 viewing；新增两处同时在看的测试 |
| 0310-D1 | `packages/client/ui-session-status/tests/status.client.spec.ts` | 正在看替身改成 viewing |
| 0310-D1 | `packages/client/ui-session-status/tests/viewing-from-main-view.client.ts` | 测试替身：单个整页时的正在看 |
| 0310-D1 | `packages/client/ui-session/README.i18n.yaml` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-session/README.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-session/README.zh.md` | 说明会话界面登记带来的行为 |
| 0310-D1 | `packages/client/ui-session/src/client/index.ts` | 提供 uiSession.surfaces，在 document 上跟焦点和按下 |
| 0310-D1 | `packages/client/ui-session/src/client/surfaces.ts` | 会话界面登记：正在看、有界面、命令对象、焦点持有者、拖放归属 |
| 0310-D1 | `packages/client/ui-session/tests/surfaces.client.spec.ts` | 会话界面登记的单测，含焦点持有者和拖放归属 |
| 0310-D2 | `packages/client/ui-workspace/README.i18n.yaml` | 说明会话界面登记带来的行为，说明两种导航模式和排除规则 |
| 0310-D2 | `packages/client/ui-workspace/README.md` | 说明会话界面登记带来的行为，说明两种导航模式和排除规则 |
| 0310-D2 | `packages/client/ui-workspace/README.zh.md` | 说明会话界面登记带来的行为，说明两种导航模式和排除规则 |
| 0310-D2 | `packages/client/ui-workspace/src/client/locales.ts` | 删掉随全局页判断一起没用的 shortcut.closePanel 词条，补导航超时提示 |
| 0310-D2 | `packages/client/ui-workspace/src/client/navigation.ts` | startSession 的当前会话改读命令对象，宿主导航排队、超时和卸载清理，统一工作区解析、排除空白会话和用户分叉，显式返回导航承诺并保留原异常 |
| 0310-D2 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 由 `gen-cordis-inspect-catalog` 生成，G2 三个公开方法的说明正文进了它 |
| 0310-D2 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 会话快捷键改读命令对象；删掉到不了的全局页判断，快捷键分叉由 requestFork 处理，整页不自动打开 |
| 0310-D2 | `packages/client/ui-workspace/tests/apply.client.spec.ts` | 整页命令对象替身，配置夹具并验证启动时直接接手，收窄测试匹配器类型或注明模拟方法仅供检查，断言不变 |
| 0310-D1 | `packages/client/ui-workspace/tests/session-status.client.ts` | 整页命令对象替身 |
| 0310-D2 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | 命令对象替身；全局页时的原因断言改成 noSession；新增焦点在 B 只作用于 B，两处来源断言改验 requestFork(a, { openWhenUnhosted: false })，重试次数改验 requestFork 三次 |
| 0310-D2 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | 整页命令对象替身，配置夹具，验证导航生命周期、排队、分叉、排除、草稿，显式丢弃测试回调返回值，断言不变 |
| 0310-D1 | `packages/extensions/ui-cordis/src/client/CordisPanel.tsx` | 面板的当前会话改读命令对象 |
| 0310-D1 | `packages/extensions/ui-cordis/src/client/index.ts` | 注入 uiSession，给面板命令对象 |
| 0310-D1 | `packages/extensions/ui-cordis/src/client/slots.ts` | 面板注入加 commandTarget |
| 0310-D1 | `packages/extensions/ui-cordis/tests/panel-placement.client.spec.tsx` | 夹具改用命令对象钩子 |
| 0310-D1 | `packages/client/ui-primitives/src/client/use-value-source.ts` | useValueSource：把渲染时的值发布成身份不变的可观察来源（右栏可见性交给会话界面） |
| 0310-D1 | `packages/client/ui-primitives/src/client/index.ts` | 导出 useValueSource |
| 0310-D1 | `packages/client/ui-primitives/tests/use-value-source.client.spec.tsx` | useValueSource 的单测 |
| 0310-D1 | `packages/client/ui-primitives/README.md` | 说明 useValueSource |
| 0310-D1 | `packages/client/ui-primitives/README.zh.md` | 说明 useValueSource |
| 0310-D1 | `packages/client/ui-primitives/README.i18n.yaml` | 说明 useValueSource 的翻译记录 |
| 0310-D1 | `packages/client/ui-subagent/src/client/sidebar-chat/index.tsx` | 右栏子 agent 对话把页签可见性交给会话界面（surface.onScreen） |
| 0310-D1 | `packages/client/ui-subagent/tests/sidebar-chat.client.spec.tsx` | 新增右栏收起后不算正在看、不当命令对象、展开后恢复的串联回归，收窄测试匹配器类型或注明模拟方法仅供检查，断言不变 |
| 0310-D1 | `packages/experimental/client-ui-sidechat/src/client/views.tsx` | 右栏侧边对话把页签可见性交给会话界面 |
| 0310-D1 | `packages/experimental/client-ui-sidechat/tests/views.client.spec.tsx` | 核页签可见性交给会话界面 |
| 0310-D1 | `packages/experimental/client-ui-forge/src/client/review-page/ReviewChat.tsx` | 评审对话把宿主可见性交给会话界面 |
| 0310-D1 | `packages/experimental/client-ui-forge/src/client/review-page/ReviewDetailPane.tsx` | 把宿主可见性传给评审对话 |
| 0310-D1 | `packages/experimental/client-ui-forge/src/client/slots.ts` | forge.review.conversation 加 onScreen |
| 0310-D1 | `packages/experimental/client-ui-forge/tests/review-chat.client.spec.tsx` | 核宿主可见性交给会话界面 |
| 0310-D5 | `docs/subsystems/client-modules.md` | 开机图声明必需条目字段 |
| 0310-D5 | `docs/subsystems/client-modules.zh.md` | 开机图声明必需条目字段 |
| 0310-D5 | `packages/client/modules/README.i18n.yaml` | 同步开机图的必需条目字段和缺项报告的双语记录 |
| 0310-D5 | `packages/client/modules/README.md` | 开机图的必需条目字段和缺项报告 |
| 0310-D5 | `packages/client/modules/README.zh.md` | 开机图的必需条目字段和缺项报告 |
| 0310-D5 | `packages/client/modules/package.json` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `packages/client/modules/src/client/manifest.ts` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `packages/client/modules/src/index.ts` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `packages/client/modules/tests/node-half.client.spec.ts` | 验证部署清单、缺项和激活失败 |
| 0310-D5 | `packages/client/web/README.i18n.yaml` | 同步部署清单和默认激活检查的双语记录 |
| 0310-D5 | `packages/client/web/README.md` | 部署清单和默认激活检查 |
| 0310-D5 | `packages/client/web/README.zh.md` | 部署清单和默认激活检查 |
| 0310-D5 | `packages/client/web/src/boot-client.ts` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `packages/client/web/tests/boot-client.client.spec.ts` | 验证部署清单、缺项和激活失败 |
| 0310-D5 | `packages/test-support/client-runtime/src/assembly/test-client.ts` | 测试运行时使用同一份激活清单 |
| 0310-D2 | `packages/client/ui-workspace/tests/navigation-config.client.ts` | 使用带宿主模式和超时的工作区配置夹具 |
| 0310-D2 | `packages/client/ui-chat/src/client/apply.ts` | 从这里分叉交 requestFork，保留截止序号和统计，由服务按模式打开一次 |
| 0310-D2 | `packages/client/ui-chat/tests/apply-inject.client.spec.tsx` | 夹具实现 requestFork，按 openWhenUnhosted 打开 |
| 0310-D2 | `packages/client/ui-workspace/src/client/index.ts` | 传递导航配置，菜单经 requestFork 且不自动打开整页 |
| 0310-D2 | `packages/client/ui-workspace/src/index.ts` | 工作区导航配置 |
| 0310-D2 | `packages/client/ui-workspace/src/types.ts` | 宿主导航开关和超时的共享类型 |
| 0310-D2 | `packages/client/ui-workspace/tests/access-assembly.client.spec.tsx` | 使用带宿主模式和超时的工作区配置夹具 |
| 0310-D2 | `packages/client/ui-workspace/tests/config.host.spec.ts` | 验证宿主导航默认值和超时限制 |
| 0310-D2 | `packages/client/ui-workspace/tests/host-home-staleness.client.spec.tsx` | 使用带宿主模式和超时的工作区配置夹具 |
| 0310-D2 | `packages/client/ui-workspace/tests/rename-assembly.client.spec.tsx` | 使用带宿主模式和超时的工作区配置夹具 |
| 0310-D2 | `packages/client/ui-workspace/tests/workspace-picker-factory.client.spec.tsx` | 使用带宿主模式和超时的工作区配置夹具 |
| 0310-D4 | `packages/client/ui-sidebar-right/README.i18n.yaml` | 同步页面命令的中英文说明 |
| 0310-D4 | `packages/client/ui-sidebar-right/README.md` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/README.zh.md` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/package.json` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/src/client/index.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/src/client/service.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/src/client/shortcuts.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/src/index.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/src/types.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/tests/apply.client.spec.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/tests/focus.client.spec.ts` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/tests/seat.client.spec.tsx` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D4 | `packages/client/ui-sidebar-right/tsconfig.json` | 页面命令优先交给宿主并保护桌面窗口 |
| 0310-D3 | `packages/client/ui-chat/src/client/apply.ts` | 文件链接、网址和压缩摘要锁定发起会话并跟随打开能力 |
| 0310-D3 | `packages/client/ui-chat/src/client/chat/compaction-preview.ts` | 文件链接、网址和压缩摘要锁定发起会话并跟随打开能力 |
| 0310-D3 | `packages/client/ui-chat/tests/apply-inject.client.spec.tsx` | 验证文件链接、网址和压缩摘要锁定发起会话并跟随打开能力 |
| 0310-D3 | `packages/client/ui-chat/tests/chat-apply.client.spec.tsx` | 右栏测试夹具按服务提供浏览器可用性 |
| 0310-D3 | `packages/client/ui-chat/tests/fence-slot.client.spec.tsx` | 右栏测试夹具按服务提供浏览器可用性 |
| 0310-D3 | `packages/client/ui-chat/tests/quota-notice.client.spec.tsx` | 右栏测试夹具按服务提供浏览器可用性 |
| 0310-D3 | `packages/client/ui-deliverables/src/client/index.ts` | 改动卡打开文件时携带来源会话 |
| 0310-D3 | `packages/client/ui-deliverables/tests/deliverables.client.spec.tsx` | 验证改动卡打开文件时携带来源会话 |
| 0310-D3 | `packages/client/ui-open-in-app/src/client/context-menus.tsx` | 网址菜单跟随接手者的浏览器可用性 |
| 0310-D3 | `packages/client/ui-open-in-app/src/client/index.ts` | 网址菜单跟随接手者的浏览器可用性 |
| 0310-D3 | `packages/client/ui-open-in-app/tests/browser-plugin.client.spec.ts` | 验证网址菜单跟随接手者的浏览器可用性 |
| 0310-D3 | `packages/client/ui-open-in-app/tests/context-menus.client.spec.ts` | 文件操作菜单夹具提供浏览器可用性 |
| 0310-D3 | `packages/client/ui-open-in-app/tests/context-menu-actions.client.spec.ts` | 验证网址菜单跟随接手者的浏览器可用性 |
| 0310-D3 | `packages/client/ui-plan/package.json` | 计划点击的无头浏览器测试依赖 |
| 0310-D3 | `packages/client/ui-plan/src/client/PlanCard.tsx` | 区分计划自动预览与手动打开并携带来源会话 |
| 0310-D3 | `packages/client/ui-plan/src/client/index.ts` | 区分计划自动预览与手动打开并携带来源会话 |
| 0310-D3 | `packages/client/ui-plan/tests/browser-plugin.client.spec.ts` | 验证区分计划自动预览与手动打开并携带来源会话 |
| 0310-D3 | `packages/client/ui-plan/tests/plan-open.e2e.ts` | 无头浏览器验证计划自动预览与切换会话后点击的触发方式和来源 |
| 0310-D3 | `packages/client/ui-plan/tests/plan-preview.client.spec.tsx` | 验证区分计划自动预览与手动打开并携带来源会话 |
| 0310-D3 | `packages/client/ui-reference/src/client/index.ts` | 文件引用携带来源会话 |
| 0310-D3 | `packages/client/ui-reference/tests/browser-plugin.client.spec.ts` | 验证文件引用携带来源会话 |
| 0310-D3 | `packages/client/ui-sidebar-right/README.i18n.yaml` | 说明右栏接手者的登记、撤销和来源规则 |
| 0310-D3 | `packages/client/ui-sidebar-right/README.md` | 说明右栏接手者的登记、撤销和来源规则 |
| 0310-D3 | `packages/client/ui-sidebar-right/README.zh.md` | 说明右栏接手者的登记、撤销和来源规则 |
| 0310-D3 | `packages/client/ui-sidebar-right/src/client/index.ts` | 右栏打开接手者、五个入口和可用性订阅 |
| 0310-D3 | `packages/client/ui-sidebar-right/src/client/service.ts` | 右栏打开接手者、五个入口和可用性订阅 |
| 0310-D3 | `packages/client/ui-sidebar-right/tests/open-handler.client.spec.ts` | 验证右栏打开接手者、五个入口和可用性订阅，显式丢弃测试回调返回值，断言不变 |
| 0310-D3 | `packages/client/ui-skill/src/client/index.ts` | 技能文档携带来源会话 |
| 0310-D3 | `packages/client/ui-skill/tests/browser-plugin.client.spec.ts` | 验证技能文档携带来源会话 |
| 0310-D3 | `packages/client/ui-subagent/src/client/index.ts` | 子会话侧开以父会话为发起者 |
| 0310-D3 | `packages/client/ui-subagent/tests/browser-plugin.client.spec.ts` | 验证子会话侧开以父会话为发起者 |
| 0313-D1 | `apps/desktop/src/welcome-backend.ts` | 桌面窗口开机外观按部署方给的可选外观收窄 |
| 0313-D1 | `apps/desktop/tests/welcome-host.spec.ts` | 验证桌面窗口开机外观按可选外观收窄 |
| 0313-D1 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 由 `gen-cordis-inspect-catalog` 生成，主题快照的可选外观字段和 setTheme 拒绝不给的外观的说明进了它 |
| 0313-D1 | `packages/client/ui-layout/tests/theme-presenter.client.spec.ts` | 主题快照夹具补可选外观字段 |
| 0313-D1 | `packages/client/ui-settings-account/tests/account.client.spec.tsx` | 主题快照夹具补可选外观字段 |
| 0313-D1 | `packages/client/ui-settings-account/tests/onboarding.client.spec.tsx` | 主题快照夹具补可选外观字段 |
| 0313-D1 | `packages/client/ui-sidebar-terminal/tests/terminal-body.client.spec.tsx` | 主题快照夹具补可选外观字段 |
| 0313-D1 | `packages/client/ui-theme/README.i18n.yaml` | 说明部署方可选外观 |
| 0313-D1 | `packages/client/ui-theme/README.md` | 说明部署方可选外观 |
| 0313-D1 | `packages/client/ui-theme/README.zh.md` | 说明部署方可选外观 |
| 0313-D1 | `packages/client/ui-theme/src/client/index.ts` | 主题运行时按可选外观收窄偏好、拒绝不给的外观，快照带可选外观 |
| 0313-D1 | `packages/client/ui-theme/src/index.ts` | 部署方配置可选外观，开机注入按它收窄 |
| 0313-D1 | `packages/client/ui-theme/src/theme-settings.ts` | 可选外观字段、校验和收窄规则 |
| 0313-D1 | `packages/client/ui-theme/tests/apply.client.spec.ts` | 设置夹具补可选外观字段 |
| 0313-D1 | `packages/client/ui-theme/tests/config.host.spec.ts` | 验证可选外观默认值、空列表拒绝和开机注入收窄 |
| 0313-D1 | `packages/client/ui-theme/tests/theme.client.spec.ts` | 验证偏好收窄和拒绝不给的外观 |
| 0313-D1 | `packages/test-support/client-runtime/src/theme.ts` | 主题快照夹具补可选外观字段 |
| 0313-D2 | `apps/desktop-host/tests/desktop-bundles.spec.ts` | 按桌面三层打包层加一份整行主题 config 的用户层，验证改字号、重启后仍只给深色，部署方改可选外观仍生效 |
| 0313-D2 | `apps/desktop/src/welcome-backend.ts` | 桌面窗口开机外观只按设置描述的 base 收窄 |
| 0313-D2 | `apps/desktop/tests/welcome-host.spec.ts` | 验证窗口开机外观只认 base 的可选外观 |
| 0313-D2 | `packages/client/ui-theme/README.i18n.yaml` | 说明可选外观只从用户层以下读 |
| 0313-D2 | `packages/client/ui-theme/README.md` | 说明可选外观只从用户层以下读 |
| 0313-D2 | `packages/client/ui-theme/README.zh.md` | 说明可选外观只从用户层以下读 |
| 0313-D2 | `packages/client/ui-theme/src/client/index.ts` | 主题运行时从设置快照的 base 读可选外观 |
| 0313-D2 | `packages/client/ui-theme/src/index.ts` | 开机注入从设置描述的 base 读可选外观 |
| 0313-D2 | `packages/client/ui-theme/src/theme-settings.ts` | offeredPreferences：从用户层以下的合成值取可选外观 |
| 0313-D2 | `packages/client/ui-theme/tests/apply.client.spec.ts` | 验证外观行按 base 灰掉、用户层的值不算 |
| 0313-D2 | `packages/client/ui-theme/tests/config.host.spec.ts` | 验证开机注入按 base 收窄、用户层的值不算 |
| 0313-D2 | `packages/client/ui-theme/tests/theme.client.spec.ts` | 验证偏好按 base 收窄、拒绝不给的外观 |
| 0313-D12 | `packages/client/ui-theme/src/client/index.ts` | 拿掉桌面字号固定键 ⌘= ⌘−（给画布缩放），字号只在设置里调 |
| 0313-D12 | `packages/client/ui-theme/tests/apply.client.spec.ts` | 字号快捷键用例换成「不登记任何快捷键」 |
| 0313-D12 | `packages/client/ui-theme/package.json` | 不再注入快捷键服务 |
| 0313-D12 | `packages/client/ui-theme/tsconfig.client.json` | 源码不再引用快捷键包 |
| 0313-D12 | `packages/client/ui-theme/README.md` | 说明不再登记字号快捷键 |
| 0313-D12 | `packages/client/ui-theme/README.zh.md` | 说明不再登记字号快捷键 |
| 0313-D12 | `packages/client/ui-theme/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D12 | `packages/client/ui-shortcuts/src/client/Reference.tsx` | 快捷键参考里删掉已不存在的两个字号命令的排序 |
| 0313-D12 | `packages/client/ui-shortcuts/tests/reference.client.spec.tsx` | 参考排序用例去掉两个字号命令 |
| 0313-D8 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 嵌入的输入框（画布卡里）不在挂载、解锁、换会话时自己抢键盘，只在宿主要时拿 |
| 0313-D8 | `packages/client/ui-conversation/src/client/input/editor/runtime.ts` | 编辑器还没挂上页面时要的焦点、拿着键盘时被宿主重建丢掉的焦点，都等下一个 root 挂上再落 |
| 0313-D8 | `packages/client/ui-conversation/src/client/input/editor/ComposerContentEditable.tsx` | 绑 root 时不把保留的光标写进页面（写了会顺手抢键盘），键盘只经 focus() 给 |
| 0313-D8 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 验证嵌入的输入框解锁、换会话都不抢键盘 |
| 0313-D8 | `packages/client/ui-conversation/tests/editor-focus.client.spec.ts` | 验证先要的焦点等编辑器挂上才落、只落一次；挂上不抢键盘；拿着键盘被重建后接回 |
| 0313-D21 | `packages/client/ui-conversation/src/client/input/draft-document.ts` | 新文件：一个 Session 的草稿内容，几个输入框各写各的、互相拿对方写的（画布 K12：同一会话开在几张卡里） |
| 0313-D21 | `packages/client/ui-conversation/src/client/input/facade.ts` | 每个输入框（表面 instance）一个编辑器，第一个用 Session 的编辑器；草稿操作作用在最后打字的那个；同一 instance 挂两次共用一个编辑器；typingIn、focus(instance) |
| 0313-D21 | `packages/client/ui-conversation/src/client/input/editor/runtime.ts` | 整篇内容导出、按别的输入框写的内容换掉自己的（不动光标、不抢键盘、清自己的撤销历史），更新时说明是不是同步来的 |
| 0313-D21 | `packages/client/ui-conversation/src/client/input/editor/ComposerContentEditable.tsx` | 卸载时只解绑仍是自己的那个 root，不解掉同一编辑器新挂上的 |
| 0313-D21 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 文件对话框绑在输入框自己的 view 上 |
| 0313-D21 | `packages/client/ui-conversation/src/client/contract/draft-editor.ts` | ComposerKeyboard 去掉共享 editor 和 bindFilePicker，改成 attachView(instance) 返回 ComposerView，加 typingIn |
| 0313-D21 | `packages/client/ui-conversation/src/client/contract/input.ts` | SessionInput.focus 可以指定给哪个输入框 |
| 0313-D21 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 输入框插槽多一个 instance |
| 0313-D21 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 把表面 instance 传给输入框 |
| 0313-D21 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 按 instance 接入草稿；别的输入框拿着键盘时卡上标 data-typing-elsewhere、下沿左边写「在另一张卡里输入…」 |
| 0313-D21 | `packages/client/ui-conversation/src/client/skeleton/InputBar.module.css` | 「在另一张卡里输入…」那一行的样子（颜色由宿主上） |
| 0313-D21 | `packages/client/ui-conversation/src/client/locales.ts` | 八种语言加「在另一张卡里输入…」 |
| 0313-D21 | `packages/client/ui-conversation/tests/composer-views.client.spec.ts` | 新文件：两个输入框同步文字、不给另一个光标、哪个拿键盘、只撤自己的、同一 instance 挂两次共用编辑器、先要键盘后挂上 |
| 0313-D21 | `packages/client/ui-conversation/tests/apply-inject.client.spec.tsx` | 文件按钮用例改成经输入框的 view 绑文件对话框 |
| 0313-D21 | `packages/client/ui-conversation/README.md` | 说明同一 Session 可以同时在几个输入框里编辑 |
| 0313-D21 | `packages/client/ui-conversation/README.zh.md` | 同上，中文 |
| 0313-D21 | `packages/client/ui-conversation/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D23 | `packages/typert/generator/src/analyzer.ts` | 包导出 `lib/types/x.d.ts` 找源码时，`src/x.ts` 不在而 `src/x.tsx` 在就用 `.tsx`（OA 品牌包的图标表是 JSX 写的，画布契约引它的 IconName 时 inspect 目录生成器崩） |
| 0313-D23 | `packages/typert/generator/tests/type-model.spec.ts` | 加一条：同面包导出的源码是 `.tsx`（keyof typeof 一张表）时，引用连到它的声明 |
| 0313-D26 | `packages/client/ui-context-menu/src/client/types.ts` | 菜单项多两样：headingBefore（一组上面的小标题）、checked（当前那项行尾打勾）；图标多一个 value 给登记的画法（画布「⌄ n」按种类画图形和颜色，K4 页签菜单两段小标题接着用） |
| 0313-D26 | `packages/client/ui-context-menu/src/client/View.tsx` | headingBefore 画成菜单的小标题行（在分隔线后面），checked 的项交给菜单的 selectedIds 打勾 |
| 0313-D26 | `packages/client/ui-context-menu/tests/overlay.client.spec.tsx` | 加一条：小标题画在开启一组的那项上面、勾只打在 checked 那项 |
| 0313-D26 | `packages/client/ui-context-menu/README.md` | 说明 headingBefore、checked 和图标的 value |
| 0313-D26 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D26 | `packages/client/ui-context-menu/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D29 | `packages/client/ui-primitives/src/client/Menu.tsx` | 菜单项多一个可选 checked：几个选项之一，交给行画成单选项、读屏读得出选没选；行的键盘、Tab、点完收回焦点都认单选项行（画布「⌄ n」当前页签打勾，K6 测试员要 aria-checked） |
| 0313-D29 | `packages/client/ui-primitives/src/client/MenuRow.tsx` | 带 checked 的行用 role=menuitemradio + aria-checked，选中的画勾；导出菜单行的选择器和判断，菜单和子菜单共用一份 |
| 0313-D29 | `packages/client/ui-primitives/src/client/useMenuSubmenu.ts` | 子菜单第一项、点完收起都认单选项行 |
| 0313-D29 | `packages/client/ui-primitives/src/client/Menu.module.css` | 空右键菜单不占位、分组分隔线这两条规则把单选项行也算成行 |
| 0313-D29 | `packages/client/ui-context-menu/src/client/View.tsx` | checked 改成逐项交给菜单行（原来经 selectedIds 只画勾、读屏读不出） |
| 0313-D29 | `packages/client/ui-context-menu/src/client/types.ts` | checked 的说明：几个选项之一，读得出选没选 |
| 0313-D29 | `packages/client/ui-context-menu/tests/overlay.client.spec.tsx` | checked 的项是单选项、aria-checked 对，不带 checked 的项还是普通项 |
| 0313-D29 | `packages/client/ui-context-menu/README.md` | checked 说明读屏读得出 |
| 0313-D29 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D29 | `packages/client/ui-context-menu/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D30 | `packages/client/ui-primitives/src/client/index.ts` | 导出说明行条目 MenuHint |
| 0313-D30 | `packages/client/ui-primitives/src/client/Menu.tsx` | 菜单项多可选 disabledReason（灰着的原因写在右边）、note（右边的短词）；分组标题多可选 icon、detail（悬停说明）；多一种说明行条目 hint；菜单多可选 minWidth（卡片实现规格 9.1，G2） |
| 0313-D30 | `packages/client/ui-primitives/src/client/MenuRow.tsx` | 行的右边只写一样：灰着的原因、说明、键依次取；原因从悬停提示改成写在右边（读屏仍当说明，不进名字）；分组标题画小图标、带悬停说明 |
| 0313-D30 | `packages/client/ui-primitives/src/client/Menu.module.css` | 全软件菜单照 9.1：内边距 5、最窄 200（可加宽）、行高 26、左右 8、图标 16、圆角 4、灰着淡字淡图标不加底色、键离字 24、说明离字 16、段小标题高 22 粗体带 12 图标、分隔线上下 4 左右 6；颜色、外框、分隔线粗细走主题能调的口子 |
| 0313-D30 | `packages/client/ui-primitives/src/client/MenuSurface.tsx` | 菜单出现 110ms（原 40ms） |
| 0313-D30 | `packages/client/ui-primitives/src/client/MenuSurface.module.css` | 菜单从上方 3px 淡入、--ease 曲线；外圆角 8（紧凑菜单 4） |
| 0313-D30 | `packages/client/ui-primitives/tests/atoms.client.spec.tsx` | 灰着的组件行把原因写在右边、不再弹提示 |
| 0313-D30 | `packages/client/ui-primitives/README.md` | 说明灰着写原因、note、分组标题图标和说明、minWidth |
| 0313-D30 | `packages/client/ui-primitives/README.zh.md` | 同上，中文 |
| 0313-D30 | `packages/client/ui-primitives/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D30 | `packages/client/ui-context-menu/src/client/types.ts` | headingBefore 改成 { label, icon?, detail? }；动作多 disabledReason、note、hint（一行说明，不是操作）；贡献多 minWidth，MenuResolution 报 minWidth |
| 0313-D30 | `packages/client/ui-context-menu/src/client/registry.ts` | 打开时取这个目标所有贡献里最大的 minWidth |
| 0313-D30 | `packages/client/ui-context-menu/src/client/store.ts` | 弹出层记下这次打开的 minWidth |
| 0313-D30 | `packages/client/ui-context-menu/src/client/index.ts` | 打开时把 minWidth 交给弹出层 |
| 0313-D30 | `packages/client/ui-context-menu/src/client/View.tsx` | 小标题的名字、图标（照 contextMenu.icon 画）、说明交给菜单；disabledReason、note、minWidth 照传 |
| 0313-D30 | `packages/client/ui-context-menu/tests/overlay.client.spec.tsx` | 小标题带图标、说明不写在行上、菜单最窄照 minWidth；灰着写原因不写键、note 写在右边 |
| 0313-D30 | `packages/client/ui-context-menu/tests/registry.client.spec.ts` | minWidth 取同一目标贡献里最大的，别的目标的不算 |
| 0313-D30 | `packages/client/ui-context-menu/README.md` | 说明小标题的图标和说明、disabledReason、note、minWidth |
| 0313-D30 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D30 | `packages/client/ui-context-menu/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D71 | `packages/client/ui-primitives/src/client/Menu.tsx` | 菜单项和组件行多可选 `noteStyle: 'tag'`：右边的短词画成小圆角标签（S9 七「上次用的」「正在看」） |
| 0313-D71 | `packages/client/ui-primitives/src/client/MenuRow.tsx` | 行收 `noteStyle`，标签样子换成 noteTag |
| 0313-D71 | `packages/client/ui-primitives/src/client/SubmenuPanel.tsx` | 子菜单的行照传 `noteStyle` |
| 0313-D71 | `packages/client/ui-primitives/src/client/Menu.module.css` | 加 `.noteTag`：高 16、圆角 8、左右 6、11 号字、弹层底的浅一档；悬停和键盘停着的行上跟着字变亮 |
| 0313-D71 | `packages/client/ui-primitives/README.md` | note 一句后补 `noteStyle: 'tag'` |
| 0313-D71 | `packages/client/ui-primitives/README.zh.md` | 同上，中文 |
| 0313-D71 | `packages/client/ui-primitives/README.i18n.yaml` | 重记中英配对 |
| 0313-D71 | `packages/client/ui-context-menu/src/client/types.ts` | 动作多可选 `noteStyle: 'tag'` |
| 0313-D71 | `packages/client/ui-context-menu/src/client/View.tsx` | `noteStyle` 照传给菜单 |
| 0313-D71 | `packages/client/ui-context-menu/tests/overlay.client.spec.tsx` | 加一条：带 `noteStyle: 'tag'` 的短词画成标签，跟普通短词不一样 |
| 0313-D71 | `packages/client/ui-context-menu/README.md` | note 一句后补 `noteStyle: 'tag'` |
| 0313-D71 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D71 | `packages/client/ui-context-menu/README.i18n.yaml` | 重记中英配对 |
| 0313-D30 | `packages/client/ui-theme/src/styles/design-platform.css` | 两套配色都加菜单行字色、悬停底色、分隔线色三个别名，默认等于原来用的令牌 |
| 0313-D30 | `packages/client/ui-theme/README.md` | 说明菜单的三个别名和两个主题口子（菜单外框投影、分隔线粗细） |
| 0313-D30 | `packages/client/ui-theme/README.zh.md` | 同上，中文 |
| 0313-D30 | `packages/client/ui-theme/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D30 | `docs/web-styling.md` | 发丝线规矩补一句：画整像素线的主题可以加粗菜单分隔线、给菜单自己的外框 |
| 0313-D30 | `docs/web-styling.zh.md` | 同上，中文 |
| 0313-D30 | `docs/web-styling.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D32 | `packages/client/ui-context-menu/src/client/View.tsx` | 小标题那一项改成独立的函数，去掉嵌套三元（verify-no-nested-ternary） |
| 0313-D32 | `packages/client/ui-primitives/src/client/MenuRow.tsx` | 图标栏按整块对齐：一块里只要有一行带图标，每一行都留图标栏，字都对齐（原来按分隔线分组算；卡片实现规格 9.1） |
| 0313-D32 | `packages/client/ui-primitives/src/client/SubmenuPanel.tsx` | 子菜单的行照传 checked、disabledReason、note，跟一级菜单一个样子（D29 漏了 checked，乙二任 12-17 报的） |
| 0313-D32 | `packages/client/ui-primitives/tests/atoms.client.spec.tsx` | 子菜单的行：选项打勾、灰着写原因、note |
| 0313-D32 | `packages/client/ui-primitives/tests/context-menu.client.spec.tsx` | 图标栏按整块对齐：别的组、子菜单的行也留图标栏 |
| 0313-D32 | `packages/client/ui-primitives/README.md` | 说明图标栏按整块对齐 |
| 0313-D32 | `packages/client/ui-primitives/README.zh.md` | 同上，中文 |
| 0313-D32 | `packages/client/ui-primitives/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D101 | `.gitattributes` | 账本 openatelier/dsh-ledger.md 按 union 合并：两边加的行都留，合并不再撞账本 |
| 0313-D90 | `packages/client/ui-attachment/src/client/ComposerAttachments.tsx` | 缩略图的嵌套三元拆成有名字的函数 `thumbnail()`（D57 碰过这个文件，嵌套检查按新增算） |
| 0313-D90 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 主按钮是否被拒提成有名字的变量 `isPrimaryDenied`，去掉嵌套三元（同上） |
| 0313-D90 | `packages/client/ui-subagent/src/client/SubagentCatalog.tsx` | 列表的三种情况改成三个并列的 `&&` 分支，去掉嵌套三元（同上） |
| 0313-D90 | `packages/experimental/client-ui-sidechat/src/client/views.tsx` | 失败与否和提示文字提成有名字的变量，去掉嵌套三元（同上） |
| 0313-D90 | `packages/experimental/timeline/src/client/TaskCard.tsx` | 原文 className 提成 `rawClassName`，有无回执改成两个并列分支，进度那处改 `&&`，去掉嵌套三元（同上） |
| 0313-D90 | `scripts/no-nested-ternary.baseline.json` | 移除上面五个文件里已消除的嵌套条件例外 |
| 0313-D92 | `packages/client/shortcuts/src/binding.ts` | macOS 键帽把 Backspace 写成 ⌫（照 macOS 自己菜单的写法），读屏仍读 Backspace；Windows、Linux 照旧写名字。ARIA 键名那处嵌套三元改成有名字的布尔 |
| 0313-D92 | `packages/client/shortcuts/tests/registry.client.spec.ts` | Backspace 在 macOS 写 ⌫、别处写名字、读屏读 Backspace |
| 0313-D92 | `scripts/no-nested-ternary.baseline.json` | 移除 binding.ts 里已消除的两条嵌套条件例外 |
| 0313-D33 | `packages/client/ui-workspace/src/client/locales.ts` | 会话菜单的文案照卡片实现规格 9.3 和 v1 规矩：「复制 Session ID」改「拷贝 Session ID」（拷贝到剪贴板叫拷贝），加「重命名会话…」（要再输入的带「…」）；对话框按钮的「重命名」不动 |
| 0313-D33 | `packages/client/ui-workspace/src/client/session-actions/context-menus.tsx` | 会话菜单的重命名项用「重命名会话…」 |
| 0313-D33 | `packages/client/ui-workspace/tests/session-menu-actions.client.spec.ts` | 会话菜单的重命名项叫 Rename session… |
| 0313-D33 | `apps/web/tests/context-menus.e2e.ts` | 会话菜单的重命名项叫 Rename session… |
| 0313-D33 | `apps/web/tests/expected/context-menus/session.txt` | 会话菜单快照跟着改 |
| 0313-D34 | `packages/client/ui-context-menu/src/client/View.tsx` | 菜单和子菜单最上面不画分隔线：线只隔开两组，一份贡献开头那组单独出现时（卡头空白处只有「卡片公共」）不画；脚部第一项前的线照留（测试员 12-17 K4 探针） |
| 0313-D34 | `packages/client/ui-context-menu/tests/overlay.client.spec.tsx` | 菜单顶、子菜单顶不画线，脚部前的线留着 |
| 0313-D34 | `packages/client/ui-context-menu/README.md` | 说明菜单和子菜单最上面不画线 |
| 0313-D34 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D34 | `packages/client/ui-context-menu/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D35 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 归档、标为已读改成 ⌥⌘A、⌥⌘U（OpenAtelier 画布交互规格 6.3：⇧⌘ 留给画布，跟改名、分叉同是 ⌥⌘）；Linux 桌面的归档保留 ⇧Ctrl+A（那里 Ctrl+A 不带 ⇧ 留给全选） |
| 0313-D35 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | 网页、桌面的归档和已读键，Linux 归档键 |
| 0313-D35 | `packages/client/ui-workspace/README.md` | 已读键改成 Command+Option+U / Control+Alt+U |
| 0313-D35 | `packages/client/ui-workspace/README.zh.md` | 同上，中文 |
| 0313-D35 | `packages/client/ui-workspace/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D36 | `packages/client/ui-workspace/tests/rename-assembly.client.spec.tsx` | D33 漏改的用例：行菜单里是「重命名会话…」「拷贝 Session ID」 |
| 0313-D36 | `packages/client/ui-workspace/tests/session-menu-actions.client.spec.ts` | D33 漏改的用例：中文的「拷贝 Session ID」「重命名会话…」 |
| 0313-D37 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | D35 加的取键名小函数，参数改名不遮住 bench（tsc 报自己引用自己） |
| 0313-D39 | `packages/client/ui-subagent/tests/sidebar-chat.client.spec.tsx` | 静态检查清零：断言 onScreen 的匹配器存成 unknown 变量，去掉两处 as unknown（verify-no-unknown-casts） |
| 0313-D100 | `scripts/product-package-policy.ts` | 声明 @openatelier/agent-contracts 是只给类型的契约包（declarations），没有运行时挂载（verify-product-use，静态检查清零） |
| 0313-D100 | `scripts/verify-product-use.ts` | declarations 类认 packages/oa/agent-contracts 这条路径 |
| 0313-D100 | `tsconfig.base.json` | 补 @openatelier/canvas/client/canvases-contract 的源码路径（search 引它，verify-product-use 要求有映射） |
| 0313-D102 | `packages/client/ui-theme/src/index.ts` | 插件入口不再导出 ALLOWED_PREFERENCES_FIELD、allowedPreference、offeredPreferences（verify-plugin-entry-exports：入口只露加载器要的；D1、D2 加的） |
| 0313-D102 | `apps/desktop-host/tests/desktop-bundles.spec.ts` | offeredPreferences 改从 ui-theme 的 theme-settings.ts 引 |
| 0313-D104 | `packages/client/ui-reference/src/client/error-codes.ts` | 新文件：文件引用预料中的失败码 REFERENCE_CHAT_CHOOSER_ALREADY_EXISTS、REFERENCE_INSERTION_UNAVAILABLE，本包只在这里定（verify-typed-errors，静态检查清零） |
| 0313-D104 | `packages/client/ui-reference/src/client/chat-targets.ts` | 预料中的失败改成 new HarnessError(说明, 码)，说明文字不变 |
| 0313-D104 | `packages/client/ui-reference/src/client/context-menu.ts` | 预料中的失败改成 new HarnessError(说明, 码)，说明文字不变 |
| 0313-D104 | `packages/client/ui-reference/package.json` | 加 dsh-error（peer + 开发依赖，照 verify-package-dependencies） |
| 0313-D104 | `packages/client/ui-session/src/client/error-codes.ts` | 新文件：会话界面预料中的失败码 UI_SESSION_FOCUS_OWNER_ALREADY_EXISTS，本包只在这里定（verify-typed-errors，静态检查清零） |
| 0313-D104 | `packages/client/ui-session/src/client/surfaces.ts` | 预料中的失败改成 new HarnessError(说明, 码)，说明文字不变 |
| 0313-D104 | `packages/client/ui-session/package.json` | 加 dsh-error（peer + 开发依赖，照 verify-package-dependencies） |
| 0313-D104 | `packages/client/ui-sidebar-right/src/client/error-codes.ts` | 新文件：右侧面板预料中的失败码 SIDEBAR_RIGHT_HANDLER_ALREADY_EXISTS，本包只在这里定（verify-typed-errors，静态检查清零） |
| 0313-D104 | `packages/client/ui-sidebar-right/src/client/service.ts` | 预料中的失败改成 new HarnessError(说明, 码)，说明文字不变 |
| 0313-D104 | `packages/client/ui-sidebar-right/package.json` | 加 dsh-error（peer + 开发依赖，照 verify-package-dependencies） |
| 0313-D104 | `packages/client/ui-theme/src/client/error-codes.ts` | 新文件：主题预料中的失败码 THEME_NOT_FOUND、THEME_UNSUPPORTED_PREFERENCE，本包只在这里定（verify-typed-errors，静态检查清零） |
| 0313-D104 | `packages/client/ui-theme/src/client/index.ts` | 预料中的失败改成 new HarnessError(说明, 码)，说明文字不变 |
| 0313-D104 | `packages/client/ui-theme/package.json` | 加 dsh-error（peer + 开发依赖，照 verify-package-dependencies） |
| 0313-D104 | `packages/client/ui-workspace/src/client/error-codes.ts` | 新文件：工作区导航预料中的失败码 WORKSPACE_NAVIGATION_UNAVAILABLE，本包只在这里定（verify-typed-errors，静态检查清零） |
| 0313-D104 | `packages/client/ui-workspace/src/client/navigation.ts` | 预料中的失败改成 new HarnessError(说明, 码)，说明文字不变 |
| 0313-D104 | `packages/client/ui-workspace/package.json` | 加 dsh-error（peer + 开发依赖，照 verify-package-dependencies） |
| 0313-D104 | `scripts/typed-errors.baseline.json` | `--prune` 删掉两条已经没有的记录（ui-theme setTheme 那条改掉了，apps/desktop main.ts 那条早已不在） |
| 0313-D154 | `packages/client/web/src/boot-screen.ts` | 启动屏交给产品画：`BootScreen` 接口（hostReady / handOff / fail / dispose），内核只告诉它走到哪一步；`PlainBootScreen` 什么都不画、失败时只写文字，给测试页和查看器这类没有自己启动屏的载体（G8，S16 二） |
| 0313-D154 | `packages/client/web/src/boot.ts` | `AppWebEntry` 必须收一个启动屏：等到 `__DSH_BOOT_READY__` 后调 hostReady、挂上应用后调 handOff、失败调 fail；加载流程不变 |
| 0313-D154 | `packages/client/web/src/boot-client.ts` | 删 `onEntryState`（只喂过 HARNESS 页的进度弧，现在没有调用方）和它的 `internal/status` 订阅、`EntryStateLabel` |
| 0313-D154 | `packages/client/web/src/loader-status.ts` | 说明改成只给激活审计用 |
| 0313-D154 | `packages/client/web/src/index.ts` | 导出 `BootScreen`、`PlainBootScreen` |
| 0313-D154 | `packages/client/web/README.md` | 启动页一节改成启动屏：产品画、内核汇报 |
| 0313-D154 | `packages/client/web/README.zh.md` | 同上，中文 |
| 0313-D154 | `packages/client/web/README.i18n.yaml` | 中英对照 --write 重记 |
| 0313-D154 | `packages/client/web/tests/boot.client.spec.ts` | 传 `PlainBootScreen`；断言改成 hostReady / handOff / fail 的时机 |
| 0313-D154 | `packages/client/web/tests/boot-client.client.spec.ts` | 去掉进度接收器，激活照旧断言 |
| 0313-D154 | `packages/test-support/client-runtime/tests/react-test-provider-page.client.spec.ts` | 传 `PlainBootScreen` |
| 0313-D154 | `packages/experimental/liveshare/tests/viewer-page.client.ts` | 传 `PlainBootScreen` |
| 0313-D154 | `apps/web/src/main.ts` | 网页入口画我们的启动屏 `@openatelier/shell/client/boot`；桌面版给它「重启后台」（`dshDesktopBoot.restart`），网页不给 |
| 0313-D154 | `apps/web/tests/assembled-boot.client.ts` | 传 `PlainBootScreen` |
| 0313-D154 | `apps/web/package.json` | 加 `@openatelier/shell` 开发依赖 |
| 0313-D154 | `apps/web/tsconfig.json` | 引外壳的 tsconfig |
| 0313-D154 | `tsconfig.base.json` | 加 `@openatelier/shell/client/boot` 的源码路径（叫 `./boot` 会让 typert 把外壳当主机面分析） |
| 0313-D154 | `apps/desktop/src/preload-app.ts` | `dshDesktopBoot.restart()`：启动屏的「重启后台」 |
| 0313-D154 | `apps/desktop/src/ipc.ts` | 加 `bootRestart` 通道 |
| 0313-D154 | `apps/desktop/src/main.ts` | 抽出 `restartApplicationAndHost`，菜单「重启应用与 Host」和启动屏共用；处理 `bootRestart` |
| 0313-D159 | `packages/client/ui-theme/tests/color-tokens.client.spec.ts` | 豁免表删掉 `boot-page.module.css`（D154 已删这个文件）；我们的启动屏只用令牌，不用豁免 |
| 0313-D112 | `packages/client/ui-settings-account/tests/quota-notice-hold.client.spec.tsx` | 右栏替身补 `canOpen`（0310-D3 起 ui-chat 挂载时就问浏览器页能不能开），给一个恒为 false 的值 |
| 0313-D112 | `packages/client/ui-sidebar-documentpreview/tests/document-seat.client.spec.tsx` | 挂右栏时给 `hostPageCommands: false` 配置（0310-D4 起右栏快捷键要读它） |
| 0313-D112 | `packages/client/ui-tool/tests/assembly-surfaces.client.spec.tsx` | 右栏替身补 `canOpen`（同 quota-notice-hold 那行） |
| 0313-D112 | `packages/client/ui-tool/tests/chat-ptc-subcalls.client.spec.tsx` | 右栏替身补 `canOpen`；点文件子行的期望带上 0310-D3 加的 `{ origin: SID }` |
| 0313-D112 | `packages/client/ui-tool/tests/toolview-slot.client.spec.tsx` | 右栏替身补 `canOpen`（两处）；点文件路径的期望带上 0310-D3 加的 `{ origin: SID }` |
| 0313-D112 | `packages/client/ui-schedule/tests/host-task-editor.client.spec.tsx` | 跟 D30 改：灰着的菜单行把原因写在右边、不再出提示气泡——菜单行按名字核（名字不含原因），「立即运行」核行内原因、不再悬停找气泡；时钟少了悬停那 0.5 秒，推到间隔结束改成 29_999 + 1；去掉只为气泡用的 matchMedia 替身 |
| 0313-D112 | `packages/experimental/liveshare/tests/viewer-session-row.client.spec.tsx` | 跟 D57 改：悬停用假时钟推 0.5 秒（`HOVER_REST_MS`）再读提示 |
| 0313-D112 | `packages/extensions/cordis-client-runner/tests/api-catalog.client.spec.ts` | `connectWorkspace` 的期望签名跟 0310-D2 改成 `options?: ConnectionOptions`（目录本身按生成器 `--check` 已是最新，只是用例里手抄的期望没跟上） |
| 0313-D96 | `packages/client/shortcuts/src/client/types.ts` | 命令可带 `icon?`（宿主图标表里的名字），目录行跟着带 `icon?`：搜索面板命令页签每条命令画自己的图标（S12 图 06，E4 补二） |
| 0313-D96 | `packages/client/shortcuts/src/client/registry.ts` | 目录行带上命令登记时的 icon，没有就不带这个字段 |
| 0313-D96 | `packages/client/shortcuts/tests/registry.client.spec.ts` | 新用例：图标进目录行，没登记图标的行没有这个字段 |
| 0313-D96 | `packages/client/shortcuts/README.md` | 说明命令可带 icon |
| 0313-D96 | `packages/client/shortcuts/README.zh.md` | 说明命令可带 icon |
| 0313-D96 | `packages/client/shortcuts/README.i18n.yaml` | 同步 icon 说明的翻译记录 |
| 0313-D163 | `tsconfig.base.json` | 加 `@openatelier/notices/client/contract` 的源码路径（E6 通知包） |
| 0313-D163 | `tsconfig.client.json` | 引新包 `packages/oa/notices` |
| 0313-D110 | `packages/api/gateway/src/remote-error-codes.ts` | 加 `gateway/carrier-lost`：单次调用没到后台、或者回执没回来（画布断线时写入要排队重发，跟后台拒绝分开；负责人 12-18 定 A） |
| 0313-D110 | `packages/api/gateway/src/client/index.ts` | carrierFailure 改发 `gateway/carrier-lost`（原来折成 `gateway/internal`，跟后台抛的错同码分不出）；回执回来了但结果解码不过照旧 `gateway/internal`，后台返回的失败保留它自己的码 |
| 0313-D110 | `packages/api/gateway/README.md` | 写明断线折成 `gateway/carrier-lost` |
| 0313-D110 | `packages/api/gateway/README.zh.md` | 同上，中文 |
| 0313-D110 | `packages/api/gateway/README.i18n.yaml` | 中英对照 --write 重记 |
| 0313-D110 | `packages/api/gateway/tests/gateway.client.spec.ts` | 三条断线用例期望改成 `gateway/carrier-lost`（details 带 endpoint） |
| 0313-D110 | `packages/client/remote-connection/src/client/index.ts` | 失败后重新检查登录的条件加上 `gateway/carrier-lost`（原来断线落在 `gateway/internal` 里，行为不变） |
| 0313-D110 | `packages/test-support/client-runtime/tests/assembly-remote-proxies.client.spec.ts` | 替身照生成的客户端折叠：规则抛错的两条期望改成 `gateway/carrier-lost` |
| 0313-D111 | `packages/api/session-controller/tests/session.client.spec.ts` | 三条「carrier throw」用例的期望跟 D110 改成 `gateway/carrier-lost`（替身照生成的客户端折叠断线） |
| 0313-D111 | `packages/api/workspace-controller/tests/transport.client.spec.ts` | 一条「carrier throw」用例的期望跟 D110 改成 `gateway/carrier-lost` |
| 0313-D285 | `packages/client/ui-conversation/src/client/contract/text-interaction.ts` | TextInteractionDefinition 加可选 `priority`：越小越先递，默认 0，同级照注册先后（通用的先后口子，OA 只读会话的交互排在引用前面，过目单 157） |
| 0313-D285 | `packages/client/ui-conversation/src/client/conversation/interaction-registry.ts` | dispatch 照 priority 排序递手势，排序在登记变化时算好一次 |
| 0313-D285 | `packages/client/ui-conversation/tests/interaction-registry.client.spec.ts` | 钉住小的先递、同级照注册先后 |
| 0313-D285 | `packages/client/ui-conversation/README.md` | 交互一段写上按 priority 先后递 |
| 0313-D285 | `packages/client/ui-conversation/README.zh.md` | 同上，中文 |
| 0313-D285 | `packages/client/ui-conversation/README.i18n.yaml` | 重记翻译对 |
| 0313-D213 | `packages/client/connection/src/client/connection.ts` | 重连循环排下一次重试时报 `{ attempt, nextAt }`（`onRetryChange`），连上时清掉：断线通知写「第 2 次 · 4 秒后再试」（G8，S16 三） |
| 0313-D213 | `packages/client/connection/src/client/index.ts` | `ConnectionHandle.retry` 只读源，跟 `state` 同一个样子；三份监听发布收成 `notifyListeners` 一处 |
| 0313-D213 | `packages/client/connection/tests/connection.client.spec.ts` | 钉排下一次重试时报的次数和时间、连上清掉 |
| 0313-D213 | `packages/host/device-hub/tests/apply.client.spec.ts` | 测试里手搓的连接补 `retry` |
| 0313-D213 | `packages/api/job-controller/tests/client-apply.client.spec.ts` | 测试里手搓的连接补 `retry` |
| 0313-D213 | `packages/api/gateway/tests/gateway.client.spec.ts` | 测试里手搓的连接补 `retry` |
| 0313-D213 | `packages/client/remote-connection/tests/apply.client.spec.ts` | 测试里手搓的连接补 `retry` |
| 0313-D214 | `apps/web/src/main.ts` | 启动屏的「重启后台」不再在这里拼：改由 `@openatelier/hosts/client/desktop-boot` 一处读 `dshDesktopBoot`（启动屏、断线通知共用，G8） |
| 0313-D214 | `tsconfig.base.json` | 加 `@openatelier/hosts/client/desktop-boot` 的源码路径 |
| 0313-D216 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 由 `gen-cordis-inspect-catalog` 生成：连接加 `retry` 源、主机连接带 `attempt` / `nextAt` 和 `restart`（G8） |
| 0313-D281 | `scripts/test-dom-environment.ts` | jsdom 没有字体加载：每个环境默认给一份 `document.fonts`，`ready` 一开始就落定（OA 外壳等字体到齐才记启动屏快照，过目单 156） |
| 0313-D289 | `packages/client/ui-conversation/tests/interaction-registry.client.spec.ts` | D285 那条用例的小工具没给 priority 时不带这个字段（exactOptionalPropertyTypes 下不许传 undefined，客户端类型检查挂了） |
| 0313-D343 | `packages/client/ui-context-menu/README.i18n.yaml` | 中英对照重记 |
| 0313-D343 | `packages/client/ui-context-menu/README.md` | 淡出 100、淡入 140 加滑 4、减少动态效果只淡 |
| 0313-D343 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D343 | `packages/client/ui-context-menu/tests/plugin.client.spec.ts` | 收起等的时间跟着改成 100 |
| 0313-D343 | `packages/client/ui-primitives/README.i18n.yaml` | 中英对照重记 |
| 0313-D343 | `packages/client/ui-primitives/README.md` | 说明菜单出法的时长、方向和 opensAbove |
| 0313-D343 | `packages/client/ui-primitives/README.zh.md` | 同上，中文 |
| 0313-D343 | `packages/client/ui-primitives/src/client/Menu.tsx` | side='top' 的菜单交 opensAbove |
| 0313-D343 | `packages/client/ui-primitives/src/client/MenuSurface.module.css` | 开：淡入 + 从长出来那一侧滑 4px（--dsh-menu-enter-from，上方的 +4）；减少动态效果只淡入淡出、不滑（原来是 0ms 不淡） |
| 0313-D343 | `packages/client/ui-primitives/src/client/MenuSurface.tsx` | MENU_TRANSITION_MS 改成开 140、收 100（OA G2：全软件菜单一个出法）；加 opensAbove：开在锚点上方的菜单往上滑 |
| 0313-D343 | `packages/client/ui-primitives/tests/menu-surface.client.spec.tsx` | 加一条：opensAbove 标在菜单和背板上 |
| 0313-D343 | `packages/client/ui-primitives/tests/menu-surface-styles.client.spec.ts` | 新：钉 140 / 100、滑 4 的方向、减少动态效果只淡 |
| 0313-D340 | `packages/client/ui-context-menu/src/client/types.ts` | `MenuPoint` 多一个可选的 `align: 'end'`：菜单右边落在这个点上（OA 右栏「⋯」、底栏缩放胶囊的菜单往左开，S11 1.5、1.9） |
| 0313-D340 | `packages/client/ui-context-menu/src/client/View.tsx` | 把点上的 align 交给共用菜单 |
| 0313-D340 | `packages/client/ui-context-menu/tests/overlay.client.spec.tsx` | 加一条：带 `align: 'end'` 时菜单按右边对齐，不带照旧 |
| 0313-D340 | `packages/client/ui-context-menu/README.md` | 说明打开点的 align |
| 0313-D340 | `packages/client/ui-context-menu/README.zh.md` | 同上，中文 |
| 0313-D340 | `packages/client/ui-context-menu/README.i18n.yaml` | 中英对照重记 |
| 0313-D341 | `scripts/gen-cordis-catalog.ts` | OA 外壳新的两个浏览器服务 barControls、barArrangement 写进不投影的服务表（文档归外壳 README）；barVisibility 的说明去掉「贴边滑出」 |
| 0313-D344 | `scripts/test-dom-environment.ts` | D281 给 jsdom 的默认 `document.fonts` 改成真正的事件目标（`ready` 落定、`status: 'loaded'`、能 addEventListener），ui-primitives 的 CommandText 听 `loadingdone` 不再在用例里抛错 |
| 0313-D345 | `packages/client/ui-theme/tests/scrollbar-styles.client.spec.ts` | 「在高一层的面上滚就要重绑滚动条色」那条：同一条规则里写了 `scrollbar-width: none` 的不算滚动容器（不画滑块）；OA 画布样式表里横着滚、藏了滚动条的页签条和 layer-2 的尺寸角标被误判 |
| 0313-D346 | `packages/client/ui-agent-team/src/client/TeamDisableConfirmation.module.css` | `.copy p + p` 标签换成 `:where(:not(:first-child))`（改成子选择器），实际 DOM 新旧计算样式逐项一样：兄弟组合符指到只有标签的那段时，插入节点会让后面的同名兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | `.warningPopover p + p:last-child` 改成 `> p:last-child:where(:not(:first-of-type))`，实际 DOM 新旧计算样式一样（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-creation-recommendations/src/client/Card.module.css` | `.info p + p`、`.locationOption > span + span` 标签换成 `:where(:not(:first-child))`（改成子选择器），实际 DOM 新旧计算样式逐项一样：兄弟组合符指到只有标签的那段时，插入节点会让后面的同名兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-primitives/src/client/settings-form/fields.module.css` | 删掉 `.help > p + p`：死规则（负责人 12-19 定删，静态检查里不给 `:has` 开例外），又是弱兄弟选择器（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-schedule/src/client/TaskManagerPage.module.css` | `.retentionRule p + p` 标签换成 `:where(:not(:first-child))`（改成子选择器），实际 DOM 新旧计算样式逐项一样：兄弟组合符指到只有标签的那段时，插入节点会让后面的同名兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-settings-account/src/client/AccountSection.module.css` | `.amount > span + span::before` 标签换成 `:where(:not(:first-child))`（改成子选择器），实际 DOM 新旧计算样式逐项一样：兄弟组合符指到只有标签的那段时，插入节点会让后面的同名兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-settings-account/src/client/DesktopOnboarding.module.css` | `input:focus-visible + span` 改成 `+ .indicator`（那个 span 本来就是 .indicator），计算样式一样（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-settings-models/src/client/WelcomeNotice.module.css` | `.copy p + p` 标签换成 `:where(:not(:first-child))`（改成子选择器），实际 DOM 新旧计算样式逐项一样：兄弟组合符指到只有标签的那段时，插入节点会让后面的同名兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-settings-subagent/src/client/SubagentLimitsFields.module.css` | `.depthTable tr + tr` 改成 `tr:where(:not(:first-child))`，计算样式一样（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-tool/src/client/tool/components/ToolDetails.module.css` | `.lines li + li` 标签换成 `:where(:not(:first-child))`（改成子选择器），实际 DOM 新旧计算样式逐项一样：兄弟组合符指到只有标签的那段时，插入节点会让后面的同名兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-user-questions/src/client/QuestionReplyView.module.css` | `.details > div + div` 改成 `> div:where(:not(:first-child))`，计算样式一样（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.module.css` | `.flatList > * + *`、`.groupSection > * + *` 等价改写成 `> :where(:not(:first-child))`：兄弟组合符指到的那段没有类、属性、id 时，页面里任何地方插入节点都会让后面的兄弟连整棵子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/client/ui-workspace/tests/browser-styles.client.spec.ts` | 按新的选择器读 2px 行距 |
| 0313-D346 | `packages/computer-use/cua/src/client/PermissionPanel.module.css` | `.card > * + *` 等价改写成 `> :where(:not(:first-child))`：兄弟组合符指到的那段没有类、属性、id 时，页面里任何地方插入节点都会让后面的兄弟连整棵子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/experimental/inspector/src/client/settings/settings.module.css` | `.rows > * + *` 等价改写成 `> :where(:not(:first-child))`：兄弟组合符指到的那段没有类、属性、id 时，页面里任何地方插入节点都会让后面的兄弟连整棵子树重算（0313 弱兄弟选择器） |
| 0313-D346 | `packages/experimental/timeline/src/client/timeline.css` | `.timeline-card-tasks>li+li` 改成 `>li:where(:not(:first-child))`，计算样式一样（0313 弱兄弟选择器） |
| 0313-D347 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 对话流里行间距的三条兄弟规则，组合符后面那段原来只有 `:not()`，改成先用 `:where()` 点名每一行都有的标记（Seat 的 flow key、在跑状态、steering 和提交回显；栏里还有出错、更早历史和锚点），特异度不变：插一条消息不再让后面每一行连子树重算（0313 弱兄弟选择器） |
| 0313-D347 | `packages/client/ui-chat/tests/turn-tail-spacing.client.spec.ts` | 按新的选择器对 Turn 尾部间距 |
| 0313-D347 | `packages/client/ui-chat/tests/chat-font-axis-styles.client.spec.ts` | 按新的选择器对空 Seat 不占行距 |
| 0313-D348 | `packages/client/ui-primitives/src/client/input-modality.ts` | 指针拿着焦点时，在获焦元素自己身上打 `data-focus-from-pointer`（FOCUS_FROM_POINTER_ATTRIBUTE），焦点挪走、换成键盘时立刻摘；只有这里打和摘，用 WeakRef 记着，不留引用（0313 focus-visible 失效） |
| 0313-D348 | `packages/client/ui-primitives/tests/input-modality.client.spec.ts` | 新五条：只标按下的控件；Tab 一下标记就摘；标记跟着焦点走；影子树只标宿主、不标里面；焦点在 body 上什么都不标 |
| 0313-D348 | `packages/client/ui-primitives/README.md` | 说明输入方式模块给获焦元素打的标记 |
| 0313-D348 | `packages/client/ui-primitives/README.zh.md` | 同上，中文 |
| 0313-D348 | `packages/client/ui-primitives/README.i18n.yaml` | 中英对照重记 |
| 0313-D348 | `packages/client/ui-theme/src/styles/focus.css` | 指针点出的焦点不画环那条，改成认获焦元素自己的标记：原来挂在 html 的属性上、最右边一段只有伪类，输入方式一换整页重算样式（4095 个元素）；`html body` 留着，管到的范围和特异度不变（0313 focus-visible 失效） |
| 0313-D348 | `packages/client/ui-theme/tests/focus-ring-styles.client.spec.ts` | 期望的选择器改用 FOCUS_FROM_POINTER_ATTRIBUTE |
| 0313-D348 | `packages/client/ui-theme/README.md` | 说明焦点环按获焦元素的标记藏 |
| 0313-D348 | `packages/client/ui-theme/README.zh.md` | 同上，中文 |
| 0313-D348 | `packages/client/ui-theme/README.i18n.yaml` | 中英对照重记 |
| 0313-D349 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.module.css` | h4～h6 后面紧跟列表、图片行前后那七条兄弟规则，组合符指到的 `p`、`ul/ol` 改成指到模块自己的 `.paragraph`、`.list`（包在 `:where()` 里，特异度不变）：流式消息每插一个块，不再让后面每个兄弟连子树重算（0313 弱兄弟选择器） |
| 0313-D349 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 段落（普通、松散列表里、脚注里）挂 `css.paragraph`，列表（含脚注那个 ol）挂 `css.list`，任务列表的 contains-task-list 用 clsx 并上 |
| 0313-D349 | `packages/client/ui-primitives/tests/markdown-corpus-class-diff.ts` | 新：比对 Markdown DOM 语料跟某个提交时的，只许元素多出 class，别的（元素、文字、属性、顺序、文件）一处不许变；这次重录前跑过 |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/blockquote-nested.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/blockquote-nested.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/cjk-strong-and-inline-code-url.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/cjk-strong-and-inline-code-url.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/entities-and-escapes.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/entities-and-escapes.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/fence-trailing-blank-lines.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/fence-trailing-blank-lines.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/footnotes.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/footnotes.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/gfm-strikethrough-and-literals.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/gfm-strikethrough-and-literals.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/hard-breaks-and-hr.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/hard-breaks-and-hr.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/heading-tight-against-list.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/heading-tight-against-list.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/headings-and-paragraphs.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/headings-and-paragraphs.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/images.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/images.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/inline-code-with-newline.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/inline-code-with-newline.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/links-and-autolinks.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/links-and-autolinks.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/lists-tight-loose-nested.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/lists-tight-loose-nested.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-edge-cases.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-edge-cases.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-inline-and-display.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-inline-and-display.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/raw-html-dropped.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/raw-html-dropped.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/reference-links-and-images.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/reference-links-and-images.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/streaming-typical-partial.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/streaming-typical-partial.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-header-only.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-header-only.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/task-lists.settled.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D349 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/task-lists.streaming.txt` | 重录：段落、列表多了 `css.paragraph`、`css.list` 两个类，别的没变（markdown-corpus-class-diff 核过） |
| 0313-D350 | `packages/client/ui-theme/tests/sibling-selectors.client.spec.ts` | 新静态检查：所有包的样式表里，兄弟组合符（`+`、`~`，含 `:has()`、`:is()`、`:where()`、`:nth-*( of …)` 里面的）指到的那段必须有类、属性或 id，`:not()` 里的不算；不开白名单（0313 弱兄弟选择器） |
| 0313-D351 | `packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.module.css` | `.flatList`、`.groupSection` 的「除第一个以外」改成 `> :where(:nth-child(n + 2))`：D346 的 `:not(:first-child)` 在没有键的末段里，会被 verify-css-selectors 当成每个重算元素都要求一遍的 :not 拦下；按位置写，两道检查都过，特异度不变 |
| 0313-D351 | `packages/client/ui-workspace/tests/browser-styles.client.spec.ts` | 按新的选择器读 2px 行距 |
| 0313-D351 | `packages/computer-use/cua/src/client/PermissionPanel.module.css` | `.card` 同上，改成 `> :where(:nth-child(n + 2))` |
| 0313-D351 | `packages/experimental/inspector/src/client/settings/settings.module.css` | `.rows` 同上，改成 `> :where(:nth-child(n + 2))` |
| 0313-D351 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 行间距三条规则拆成「每种行标记一条选择器」，每条都是单参数 `:where(标记)`：Chromium 只对单参数的 `:where()` 按里面的标记分桶，多参数的落进通配桶；左边沿用的空 Seat `:has()` 拆开后每条重复一次，按门禁的例外写法注明；`.older + 流` 那条单独成一条规则，仍记在基线里 |
| 0313-D351 | `packages/client/ui-chat/tests/turn-tail-spacing.client.spec.ts` | 按每种标记一条的选择器对 Turn 尾部间距 |
| 0313-D351 | `packages/client/ui-chat/tests/chat-font-axis-styles.client.spec.ts` | 按每种标记一条的选择器对空 Seat 不占行距 |
| 0313-D351 | `scripts/css-selectors.baseline.json` | `--prune` 退掉 ChatView 改写前那几条选择器的旧记录（规则已改写，或由例外注释说明） |
| 0313-D352 | `tsconfig.base.json` | 补 `@openatelier/ui-brand/client/quiet-scroll` 一条手写 paths，指到 src：细滚动条挪进 ui-brand 时只加了 package.json 的 exports，漏了这条，测试经 exports 解析到没打包的 lib/types，找不到样式表 |
| 0313-D353 | `scripts/gen-tsconfig-paths.ts` | `--check` 也查 `@openatelier/*` 包：exports 里每个解析进 `./lib/` 的入口都要有一条同名的手写 paths，缺了报出名字（typert 生成的 `./lib/typert.*`、原样带的文件、带 `*` 的模式不算）；以前只查 `@deepseek-ai/dsh-` 的包名本身，OA 子入口漏了 paths 会悄悄解析到 lib，没打包的副本里就找不到样式表（D352） |
| 0313-D353 | `scripts/gen-tsconfig-paths.spec.ts` | 哪些入口要映射的单测；提交的配置映射了全部 OA 入口，去掉 quiet-scroll 那一行就报它 |
| 0313-D400 | `tsconfig.base.json` | 地址场景由对话卡提供，移除画布联动类表的映射，登记对话卡的 link-scenes 子入口 |
| 0313-D421 | `scripts/gen-third-party-notices.ts` | 从外壳分发的两份 OFL 取版权声明并链接许可原文，注明字体文件中的版本号 |
| 0313-D421 | `THIRD_PARTY_NOTICES.md` | 由 gen-third-party-notices 生成 Inter 4.001 和 JetBrains Mono 2.211 的许可条目 |
| 0313-D402 | `tsconfig.base.json` | 对话卡的跨端数据契约与浏览器服务各用自己的入口 |
| 0313-D402 | `tsconfig.host.json` | 整窗测试引用对话卡的场景常量，只编译共享数据契约 |
| 0313-D360 | `scripts/gen-cordis-catalog.ts` | 外壳浏览器服务 accentColor 接收当前画布色和预览色，接口由外壳 README 说明，不投影到 Host 目录 |
| 0313-D521 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 连续切工作区时，草稿交接可指明前一次写入后的来源会话 |
| 0313-D521 | `packages/client/ui-conversation/src/client/apply.ts` | 从实际来源会话移动文字和附件，避免读到选择时已过期的输入框 |
| 0315-D700 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 声明输入栏的画面槽 conversation.composer.bar.view 和它收到的 ComposerBarViewProps |
| 0315-D700 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 输入栏只留接线，画面经画面槽渲染，行为不变 |
| 0315-D700 | `packages/client/ui-conversation/src/client/skeleton/InputBarView.tsx` | 原来的输入栏画面原样搬出，作为画面槽的默认条目 |
| 0315-D700 | `packages/client/ui-conversation/src/client/apply.ts` | 登记默认画面 |
| 0315-D700 | `packages/client/ui-conversation/src/client/index.ts` | 导出默认画面、DraftEditor 和画面槽的类型，供换画面的插件使用 |
| 0315-D700 | `packages/client/ui-conversation/README.md` | 说明画面槽：输入栏管行为，画面可以单独换 |
| 0315-D700 | `packages/client/ui-conversation/README.zh.md` | 说明画面槽：输入栏管行为，画面可以单独换 |
| 0315-D700 | `packages/client/ui-conversation/README.i18n.yaml` | 同步画面槽说明的翻译记录 |
| 0315-D700 | `docs/subsystems/slots.md` | 插槽树加上画面槽 |
| 0315-D700 | `docs/subsystems/slots.zh.md` | 插槽树加上画面槽 |
| 0315-D700 | `packages/client/ui-conversation/tests/default-bar-view.client.tsx` | 直接挂输入栏的用例经它画出默认画面 |
| 0315-D700 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 测试桩补画面槽，断言不变 |
| 0315-D700 | `packages/client/ui-conversation/tests/input-matrix.client.spec.tsx` | 测试桩补画面槽，断言不变 |
| 0315-D700 | `packages/client/ui-conversation/tests/input-scenarios.client.spec.tsx` | 测试桩补画面槽，断言不变 |
| 0315-D700 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 测试桩补画面槽，断言不变 |
| 0315-D700 | `packages/client/ui-conversation/tests/composer-bar-view.client.spec.tsx` | 真注册里：换上的画面生效，它抛错时退回默认画面 |
| 0315-D700 | `scripts/no-nested-ternary.baseline.json` | 输入栏里搬走、改写掉的三处嵌套条件从基线退役 |
| 0315-D700 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 主按钮的样子用语句取值，不写嵌套三元 |
| 0315-D700 | `packages/client/ui-conversation/src/client/skeleton/InputBarView.tsx` | 活动区的 class 先算好再用，不嵌在三元里 |
| 0315-D701 | `packages/client/ui-conversation/src/submission-settings.ts` | 2.0 在跑时 ↩ 默认插话，⌃↩ / ⌘↩ 排队（主人决定 191） |
| 0315-D701 | `packages/client/ui-conversation/tests/enter-behavior-row.client.spec.tsx` | 默认显示插话，改选的值换成排队 |
| 0315-D701 | `packages/client/ui-conversation/tests/submission-policy.client.spec.ts` | 默认是插话，改成非默认值的那一步换成排队 |
| 0315-D702 | `packages/client/ui-conversation/src/client/stop-shortcut.ts` | 在对话或输入框里按一下 Esc 就停止当前轮（主人决定 192），局部控件、模态层、输入法、等待回应时照旧不停 |
| 0315-D702 | `packages/client/ui-conversation/src/client/apply.ts` | 停止命令的键位从 Esc Esc 改成 Esc |
| 0315-D702 | `packages/client/ui-conversation/README.md` | 停止快捷键改成按一下 Esc，说明哪些情况不停 |
| 0315-D702 | `packages/client/ui-conversation/README.zh.md` | 停止快捷键改成按一下 Esc，说明哪些情况不停 |
| 0315-D702 | `packages/client/ui-conversation/README.i18n.yaml` | 同步停止快捷键说明的翻译记录 |
| 0315-D702 | `packages/client/ui-conversation/tests/stop-shortcut.client.spec.ts` | 按一下就停，各种不停的情况逐条核对 |
| 1227-esc-D1 | `packages/client/ui-conversation/src/client/stop-shortcut.ts` | 等批准、等回答时按 Esc 也停，照 Paseo；停止键只在底座登记，插件插不进这处判断。提问卡的输入框里不停 |
| 1227-esc-D1 | `packages/client/ui-conversation/src/client/apply.ts` | 登记停止键时不再传等待中的请求 |
| 1227-esc-D1 | `packages/client/ui-conversation/README.md` | 说明等批准、等回答时 Esc 也停，以及哪里不停 |
| 1227-esc-D1 | `packages/client/ui-conversation/README.zh.md` | 说明等批准、等回答时 Esc 也停，以及哪里不停 |
| 1227-esc-D1 | `packages/client/ui-conversation/README.i18n.yaml` | 同步停止键说明的翻译记录 |
| 1227-esc-D1 | `packages/client/ui-conversation/tests/stop-shortcut.client.spec.ts` | 等批准、等回答都停，提问卡的按钮上停、输入框里不停 |
| 1227-question-styles-D1 | `packages/client/ui-user-questions/tests/question-composer-styles.client.spec.ts` | 选项说明的字号、行高早已跟着界面字号走（1224-appearance-D3），断言改成现在的写法 |
| 0315-D702 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 停止按钮提示里的键位改成 Esc |
| 0315-D702 | `packages/client/shortcuts/src/index.ts` | Host 入口不再带配置：唯一的 stopSequenceMs 跟着连按两下删掉 |
| 0315-D702 | `packages/client/shortcuts/src/client/index.ts` | 去掉 stopSequenceMs 和发给固定输入的 reset |
| 0315-D702 | `packages/client/shortcuts/src/client/types.ts` | 固定输入只剩按键，去掉只为连按序列存在的 reset |
| 0315-D702 | `packages/client/shortcuts/src/client/dom.ts` | 去掉为连按序列发 reset 的那套监听和计时，模态缓存照旧失效 |
| 0315-D702 | `packages/client/shortcuts/src/client/native.ts` | 去掉原生输入的 reset 参数 |
| 0315-D702 | `packages/client/shortcuts/README.md` | 删掉 stopSequenceMs 和 DOM 序列重置的说明 |
| 0315-D702 | `packages/client/shortcuts/README.zh.md` | 删掉 stopSequenceMs 和 DOM 序列重置的说明 |
| 0315-D702 | `packages/client/shortcuts/README.i18n.yaml` | 同步快捷键说明的翻译记录 |
| 0315-D702 | `packages/client/shortcuts/tests/config.host.spec.ts` | Host 入口没有配置可校验 |
| 0315-D702 | `packages/client/shortcuts/tests/fixed-input.client.spec.ts` | 删掉 reset 的用例，观察者中途移除改用按键核对 |
| 0315-D702 | `packages/client/shortcuts/tests/dom.client.spec.ts` | 弹层开关不再发 reset |
| 0315-D702 | `packages/client/shortcuts/tests/native.client.spec.ts` | 原生输入不再带 reset |
| 0315-D702 | `packages/client/shortcuts/tests/composing-press.client.spec.ts` | 跟上原生输入的参数 |
| 0315-D702 | `packages/client/shortcuts/tests/service.client.spec.ts` | 服务不再收配置 |
| 0315-D702 | `apps/desktop/tests/keyboard.spec.ts` | 跟上原生输入的参数 |
| 0315-D702 | `packages/client/ui-layout/tests/apply.client.spec.ts` | 快捷键服务不再收配置 |
| 0315-D702 | `packages/experimental/inspector/tests/bottom.client.spec.tsx` | 快捷键服务不再收配置 |
| 0315-D702 | `packages/client/ui-shortcuts/tests/commands.client.spec.ts` | 停止命令的键位是 Esc |
| 0315-D702 | `packages/client/ui-theme/tests/apply.client.spec.ts` | 测试用的快捷键替身去掉 reset |
| 0315-D702 | `scripts/no-nested-ternary.baseline.json` | 删掉的 stop-sequence 用例从基线退役 |
| 0315-D703 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 输入栏收到这个 occurrence 的工作区选择器 ComposerWorkspacePicker，并交给画面 |
| 0315-D703 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | Hero chip 和输入栏共用一个工作区选择器，选中时照旧带上草稿 |
| 0315-D703 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 把工作区选择器传给画面 |
| 0315-D703 | `packages/client/ui-conversation/src/client/index.ts` | 导出 ComposerWorkspacePicker |
| 0315-D703 | `packages/client/ui-conversation/README.md` | 说明画面能经输入栏拿到工作区选择器 |
| 0315-D703 | `packages/client/ui-conversation/README.zh.md` | 说明画面能经输入栏拿到工作区选择器 |
| 0315-D703 | `packages/client/ui-conversation/README.i18n.yaml` | 同步工作区选择器说明的翻译记录 |
| 0315-D703 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 输入栏拿到的选择器跟 Hero chip 同一个，选中时带草稿切过去 |
| 0315-D704 | `packages/client/ui-conversation/src/client/contract/slots.ts` | conversation.content 的输入加可选的 composerOwnsWorkspace，默认关 |
| 0315-D704 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | composerOwnsWorkspace 为真时 Hero 不画工作区那一行，只在要画时才组这一行 |
| 0315-D704 | `packages/client/ui-conversation/README.md` | 说明 composerOwnsWorkspace |
| 0315-D704 | `packages/client/ui-conversation/README.zh.md` | 说明 composerOwnsWorkspace |
| 0315-D704 | `packages/client/ui-conversation/README.i18n.yaml` | 同步 composerOwnsWorkspace 说明的翻译记录 |
| 0315-D704 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 开、关两种：工作区那一行画不画，输入栏的选择器照旧能用 |
| 0315-D706 | `packages/client/ui-workspace/src/client/contract/slots.ts` | workspace.picker 工厂的输入加可选的 addOnly：只要「添加」，直接选目录 |
| 0315-D706 | `packages/client/ui-workspace/src/client/WorkspacePicker.tsx` | 工厂把 addOnly 交给选择器流程 |
| 0315-D706 | `packages/client/ui-workspace/README.md` | 说明 addOnly |
| 0315-D706 | `packages/client/ui-workspace/README.zh.md` | 说明 addOnly |
| 0315-D706 | `packages/client/ui-workspace/README.i18n.yaml` | 同步 addOnly 说明的翻译记录 |
| 0315-D706 | `packages/client/ui-workspace/tests/workspace-picker-factory.client.spec.tsx` | addOnly 时打开就直接选目录、不出菜单，建好的工作区经 onPick 报回 |
| 0315-D712 | `packages/client/ui-permission-presets/src/client/index.ts` | 通过 permissionOptions 共享当前会话预设的本地化名字和确认说明 |
| 0315-D714 | `packages/client/ui-permission-presets/src/client/index.ts` | 向预设名称消费者提供语言变更订阅 |
| 0315-D715 | `scripts/gen-cordis-catalog.ts` | 登记会话权限选项的文档归属 |
| 0315-D715 | `packages/client/ui-permission-presets/README.md` | 登记会话权限选项的文档归属 |
| 0315-D715 | `packages/client/ui-permission-presets/README.zh.md` | 登记会话权限选项的文档归属 |
| 0315-D715 | `packages/client/ui-permission-presets/README.i18n.yaml` | 登记会话权限选项的文档归属 |
| 0315-D716 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 重新生成客户端权限选项服务索引 |
| 0315-D650 | `tsconfig.base.json` | 指向对话输入框模型的源码入口 |
| 0315-D650 | `tsconfig.client.json` | 浏览器类型检查包含输入框模型 |
| 0315-D653 | `scripts/verify-package-readme-model-experience.ts` | 登记输入框通过会话选择模型和强度对模型的间接影响 |
| 0315-D650 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 生成输入框模型公开类型的检查目录 |
| 0315-D657 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 输入框的主按钮沿用 DSH 操作，重新生成精简后的模型接口目录 |
| 0314-D600 | `apps/desktop-host/package.json` | 桌面宿主依赖对话树页签插件 |
| 0314-D600 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面打包清单包含对话树插件 |
| 0314-D600 | `apps/desktop/tests/prepare-package-set.spec.ts` | 核实桌面包携带对话树插件 |
| 0314-D600 | `tsconfig.base.json` | 登记对话树插件的宿主和客户端入口 |
| 0314-D600 | `tsconfig.client.json` | 编译对话树客户端 |
| 0314-D600 | `scripts/verify-package-readme-model-experience.ts` | 对话树只展示已有会话，不生成模型输入 |
| 0316-D800 | `tsconfig.base.json` | 登记对话树逻辑层的源码入口 |
| 0316-D800 | `tsconfig.client.json` | 编译对话树模型 |
| 0316-D800 | `scripts/verify-package-readme-model-experience.ts` | 对话目录与页签状态不进入模型输入 |
| 0316-D802 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 重新生成含对话树模型公开类型的客户端检查目录 |
| 0316-D804 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 对话树使用独立的声明名后重新生成，保留会话和输入框的检查类型 |
| 0316-D900 | `packages/client/ui-reference/src/client/session-drop.ts` | 按嵌入输入框实例接收会话引用并归还焦点 |
| 0316-D900 | `packages/client/ui-reference/tests/session-drop.client.spec.tsx` | 按嵌入输入框实例接收会话引用并归还焦点 |
| 0316-D901 | `packages/client/ui-conversation/src/client/contract/draft-editor.ts` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D901 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D901 | `packages/client/ui-conversation/src/client/input/editor/chip-node.tsx` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D901 | `packages/client/ui-conversation/src/client/input/editor/runtime.ts` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D901 | `packages/client/ui-conversation/src/client/input/facade.ts` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D901 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D901 | `packages/client/ui-conversation/tests/composer-views.client.spec.ts` | 向输入框画面提供草稿引用和按实例撤下的操作，保留编辑器实体与撤销记录 |
| 0316-D805 | `packages/api/workspace-controller/src/client/model.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/src/client/service.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/src/commands.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/src/index.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/src/types.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/tests/remote/workspace.client.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/tests/transport.client.spec.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/api/workspace-controller/tests/workspace-controller.host.spec.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/extensions/cordis-client-runner/tests/api-catalog.client.spec.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/test-support/client-runtime/src/workspaces.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/workspace/workspace/src/index.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `packages/workspace/workspace/tests/workspace.spec.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D805 | `scripts/gen-cordis-catalog.ts` | 单条归档返回本次是否新增，跨窗口撤销只恢复自己的写入 |
| 0316-D807 | `docs/subsystems/workspace.md` | 同步生成单会话归档回执和客户端服务返回值 |
| 0316-D807 | `docs/subsystems/workspace.zh.md` | 同步生成单会话归档回执和客户端服务返回值 |
| 0316-D807 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 同步生成单会话归档回执和客户端服务返回值 |
| 0316-D806 | `packages/api/session-controller/src/index.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D806 | `packages/api/workspace-controller/src/client/model.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D806 | `packages/api/workspace-controller/src/client/service.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D806 | `packages/api/workspace-controller/src/commands.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D806 | `packages/api/workspace-controller/src/types.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D806 | `packages/workspace/workspace/src/index.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D806 | `packages/workspace/workspace/tests/workspace.spec.ts` | 按确认时的主会话集合核对整项目归档，成员变化整组拒绝 |
| 0316-D809 | `docs/subsystems/workspace.md` | 重新生成整项目归档成员核对的工作区文档 |
| 0316-D809 | `docs/subsystems/workspace.zh.md` | 重新生成整项目归档成员核对的工作区文档 |
| 0316-D811 | `packages/test-support/client-runtime/tests/runtime.client.spec.tsx` | 测试替身未归档会话时返回未新增回执 |
| 0316-D857 | `packages/client/ui-workspace/src/client/contract/slots.ts` | 把旧会话菜单槽的唯一声明抽到共享工厂，保留插件输入和开关钩子 |
| 0316-D857 | `packages/client/ui-workspace/src/client/index.ts` | 把旧会话菜单槽的唯一声明抽到共享工厂，保留插件输入和开关钩子 |
| 0316-D857 | `packages/client/ui-workspace/tests/apply.client.spec.ts` | 把旧会话菜单槽的唯一声明抽到共享工厂，保留插件输入和开关钩子 |
| 0316-D815 | `packages/api/workspace-controller/src/client/model.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/api/workspace-controller/src/client/service.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/api/workspace-controller/src/commands.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/api/workspace-controller/src/index.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/api/workspace-controller/src/types.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/api/workspace-controller/tests/remote/workspace.client.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/test-support/client-runtime/src/workspaces.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/workspace/workspace/src/index.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `packages/workspace/workspace/tests/workspace.spec.ts` | 可见置顶项按预期次序原子移动，保留隐藏项位置和现有置顶语义 |
| 0316-D815 | `scripts/gen-cordis-catalog.ts` | 登记可见置顶项移动请求类型的工作区文档归属 |
| 0316-D817 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | 补齐测试替身的置顶移动签名，保留原有断言 |
| 0316-D813 | `packages/api/workspace-controller/src/client/model.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/api/workspace-controller/src/index.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/api/workspace-controller/src/types.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/api/workspace-controller/tests/remote/workspace.client.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/api/workspace-controller/tests/workspace-controller.host.spec.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/workspace/workspace/src/index.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/workspace/workspace/src/spec.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `packages/workspace/workspace/tests/workspace.spec.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D813 | `scripts/gen-cordis-catalog.ts` | 只加归档时间持久字段和按权限分批读取的只读查询，旧增量帧和回执不变 |
| 0316-D816 | `packages/api/workspace-controller/src/client/service.ts` | 只加祖先归档或父链错误时拒绝恢复，其他行为不变 |
| 0316-D816 | `packages/api/workspace-controller/src/commands.ts` | 只加祖先归档或父链错误时拒绝恢复，其他行为不变 |
| 0316-D816 | `packages/api/workspace-controller/src/types.ts` | 只加祖先归档或父链错误时拒绝恢复，其他行为不变 |
| 0316-D816 | `packages/workspace/workspace/src/index.ts` | 只加祖先归档或父链错误时拒绝恢复，其他行为不变 |
| 0316-D816 | `packages/workspace/workspace/tests/workspace.spec.ts` | 只加祖先归档或父链错误时拒绝恢复，其他行为不变 |
| 0316-D818 | `packages/workspace/workspace/tests/workspace.spec.ts` | 按字段名描述普通分叉测试，断言不变 |
| 0316-D820 | `packages/api/session-controller/src/client/sessions/lineage.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D820 | `packages/api/session-controller/src/client/sessions/manager.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D820 | `packages/api/session-controller/src/client/sessions/service.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D820 | `packages/api/session-controller/src/list.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D820 | `packages/api/session-controller/src/types.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D820 | `packages/api/session-controller/tests/list-scheduling.host.spec.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D820 | `packages/api/session-controller/tests/sessions-service.client.spec.ts` | 会话列表只透传可选的原始创建时间，旧列表排序和缺值语义不变 |
| 0316-D822 | `packages/workspace/workspace/src/index.ts` | 恢复受限时提示最近归档祖先，已删除的父记录不拦恢复 |
| 0316-D822 | `packages/workspace/workspace/tests/workspace.spec.ts` | 恢复受限时提示最近归档祖先，已删除的父记录不拦恢复 |
| 0316-D825 | `packages/api/workspace-controller/src/client/model.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D825 | `packages/api/workspace-controller/src/client/service.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D825 | `packages/api/workspace-controller/src/commands.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D825 | `packages/api/workspace-controller/src/types.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D825 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D825 | `packages/api/workspace-controller/tests/workspace-controller.host.spec.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D825 | `packages/workspace/workspace/src/index.ts` | 补置顶冲突类型、增量读归档日期、显式初始化工作区状态 |
| 0316-D823 | `packages/api/session-controller/src/archived-session-gate.ts` | 同 ID 脱离只通过工作区 isDetached 判断，保留未脱离会话的原有行为 |
| 0316-D823 | `packages/api/workspace-controller/src/client/model.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/api/workspace-controller/src/client/service.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/api/workspace-controller/src/feed.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/api/workspace-controller/src/index.ts` | 脱离回执只经工作区 detachedRecord 读取已提交记录 |
| 0316-D823 | `packages/api/workspace-controller/src/types.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/api/workspace-controller/tests/remote/workspace.client.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/subagent/subagent/src/archive-admission.ts` | 同 ID 脱离只通过工作区 isDetached 判断，保留未脱离会话的原有行为 |
| 0316-D823 | `packages/test-support/client-runtime/src/workspaces.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/workspace/workspace/src/index.ts` | 工作区统一经 detachedRecord 读取脱离记录，恢复与脱离沿用会话归属深度上限 |
| 0316-D823 | `packages/workspace/workspace/src/spec.ts` | 登记同 ID 子会话解除关系、归档继承边界和共享工作区命令 |
| 0316-D823 | `packages/workspace/workspace/tests/workspace.spec.ts` | 验证脱离记录的幂等、重启读取及拒绝后无记录 |
| 0316-D823 | `packages/api/session-controller/tests/archived-session-gate.host.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D823 | `packages/subagent/subagent/tests/archive-admission.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D823 | `packages/core/session/src/types.ts` | 会话纯函数入口定义归属路径深度上限和最近归档祖先判定，不加载服务 |
| 0316-D827 | `scripts/gen-cordis-catalog.ts` | 登记脱离接口、detachedRecord 返回值与工作区文档的类型链接 |
| 0316-D827 | `packages/workspace/workspace/src/index.ts` | 补全脱离服务说明 |
| 0311-D24 | `packages/workspace/workspace/src/index.ts` | 脱离子会话时用一个状态对象记下是否已提交，原来的写法过不了类型 lint |
| 0316-D827 | `packages/api/workspace-controller/src/client/service.ts` | 补全脱离服务说明 |
| 0316-D828 | `packages/api/workspace-controller/src/client/model.ts` | 补全客户端解除归属方法的导出说明 |
| 0316-D905 | `packages/client/ui-conversation/src/client/input/editor/runtime.ts` | 退格和前向删除跨过隐藏会话引用，保留可见行内引用的删除行为 |
| 0316-D905 | `packages/client/ui-conversation/tests/composer-views.client.spec.ts` | 退格和前向删除跨过隐藏会话引用，保留可见行内引用的删除行为 |
| 0316-D826 | `packages/api/session-controller/src/agent.ts` | 同 ID 脱离只通过工作区 isDetached 判断，保留未脱离会话的原有行为 |
| 0316-D826 | `packages/api/session-controller/src/client/contract/sessions.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/src/client/sessions/manager.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/src/client/sessions/service.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/src/commands.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/src/history/controller.ts` | 同 ID 脱离只通过工作区 isDetached 判断，保留未脱离会话的原有行为 |
| 0316-D826 | `packages/api/session-controller/src/web/controller.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/tests/sessions-service.client.spec.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/tests/transport.host.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D826 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/subagent/subagent/src/manager.ts` | 同 ID 脱离只通过工作区 isDetached 判断，保留未脱离会话的原有行为 |
| 0316-D826 | `packages/subagent/subagent/tests/continuation-presets.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D826 | `packages/test-support/client-runtime/src/sessions.ts` | 同 ID 脱离只对持久记录生效，公共契约 ISessions.applyDetachedSessions 由 component-chat 订阅工作区后调用 |
| 0316-D826 | `packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D826 | `packages/api/session-controller/tests/session-fork.host.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D826 | `packages/api/session-controller/tests/session-presets.host.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D826 | `packages/subagent/subagent/tests/continuation.spec.ts` | 脱离状态改由注册表查询，测试替身只提供查询方法，原断言保留 |
| 0316-D829 | `packages/client/ui-conversation/tests/conversation-registry.client.spec.ts` | 补齐对话注册测试替身的 applyDetachedSessions，原断言不变 |
| 0316-D831 | `packages/api/workspace-controller/src/client/archive-owner.ts` | 工作区只读订阅最近归档祖先，聊天卡和树共用判定，解除订阅释放两个清单 |
| 0316-D831 | `packages/api/workspace-controller/src/client/index.ts` | 工作区只读订阅最近归档祖先，聊天卡和树共用判定，解除订阅释放两个清单 |
| 0316-D831 | `packages/api/workspace-controller/src/types.ts` | 工作区只读订阅最近归档祖先，聊天卡和树共用判定，解除订阅释放两个清单 |
| 0316-D831 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 工作区只读订阅最近归档祖先，聊天卡和树共用判定，解除订阅释放两个清单 |
| 0316-D831 | `packages/api/workspace-controller/tsconfig.client.json` | 工作区只读订阅最近归档祖先，聊天卡和树共用判定，解除订阅释放两个清单 |
| 0316-D833 | `packages/api/workspace-controller/src/client/archive-owner.ts` | 工作区订阅直接复用会话纯函数入口的最近归档祖先判定 |
| 0316-D833 | `packages/api/workspace-controller/src/client/index.ts` | 工作区浏览器入口提供只读归档订阅，纯查询由会话模块提供 |
| 0316-D833 | `packages/api/workspace-controller/src/types.ts` | 归档判定只通过工作区浏览器模块导出，避免插件跨包引用协议实现 |
| 0316-D833 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 改名用例明确父行的来源和直属关系 |
| 0321-D1080 | `packages/api/terminal-controller/src/types.ts` | 终端可以不属于会话、按目录归属：加带首条命令的 DirectoryTerminalCreateRequest 和 terminal/invalid-directory 错误码 |
| 0321-D1080 | `packages/api/terminal-controller/src/index.ts` | 加 6 个按目录归属的 Remote（…InDirectory）：终端登记进原有的 owners、键是归属键、不挂会话卸载钩子，创建后可写首条命令；原有 attach、rename、close 转调共用的内部方法，行为不变 |
| 0321-D1080 | `packages/api/terminal-controller/src/terminal.ts` | initialInput：建终端时写第一笔输入，不走输入控制权 |
| 0321-D1080 | `packages/api/terminal-controller/tests/directory.spec.ts` | 按目录归属的终端的 13 条用例（新文件） |
| 0321-D1080 | `packages/api/terminal-controller/README.md` | 说明不属于会话、按目录归属的终端 |
| 0321-D1080 | `packages/api/terminal-controller/README.zh.md` | 说明不属于会话、按目录归属的终端 |
| 0321-D1080 | `packages/api/terminal-controller/README.i18n.yaml` | 同步上面说明的中英配对记录 |
| 0321-D1081 | `packages/api/terminal-controller/src/client/index.ts` | webTerminals.start 按定好的身份新开终端并立刻起进程；按归属选 Remote（目录归属走宿主的 …InDirectory）；close 等清理做完后回答 ended 或 failed，不拒绝，原调用处不受影响 |
| 0321-D1081 | `packages/api/terminal-controller/src/client/model.ts` | TerminalRemote 收成视图用到的十个操作（原有替身不用补新方法）；TerminalView 可带首条命令进创建请求 |
| 0321-D1081 | `packages/api/terminal-controller/tests/start.client.spec.ts` | start 和目录归属的 8 条用例（新文件） |
| 0321-D1082 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 终端的 6 个新 Remote 端点记成 owner-only：分享的查看者用不了任何终端 |
| 0321-D1085 | `tsconfig.base.json` | 终端页签组件包三个入口的源码路径映射：包入口、客户端入口、客户端契约 |
| 0321-D1085 | `tsconfig.client.json` | 终端页签组件包登记进客户端类型检查 |
| 0321-D1085 | `apps/desktop-host/package.json` | 桌面主机依赖终端页签组件包 |
| 0321-D1085 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面打包清单带上终端页签组件包 |
| 0321-D1085 | `apps/desktop/tests/prepare-package-set.spec.ts` | 桌面打包清单用例的插件名单带上终端页签组件包 |
| 0321-D1085 | `scripts/verify-package-readme-model-experience.ts` | 包 README 的模型体验检查登记终端页签组件包：只在浏览器里画 shell，内容不进模型请求 |
| 0321-D1085 | `scripts/gen-cordis-catalog.ts` | OA 新的客户端浏览器服务 ctx.terminal 写进不投影的服务表（文档归终端包 README）；目录归属终端的创建请求类型登记文档归属 |
| 0321-D1086 | `docs/subsystems/workspace.md` | 由 gen-cordis-catalog 生成：终端控制器按目录归属的 6 个端点写进工作区子系统文档 |
| 0321-D1086 | `docs/subsystems/workspace.zh.md` | 由 gen-cordis-catalog 生成：同上的中文页 |
| 0321-D1100 | `tsconfig.base.json` | 浏览器页签组件包三个入口的源码路径映射：包入口、客户端入口、客户端契约 |
| 0321-D1100 | `tsconfig.client.json` | 浏览器页签组件包登记进客户端类型检查 |
| 0321-D1100 | `apps/desktop-host/package.json` | 桌面主机依赖浏览器页签组件包 |
| 0321-D1100 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面打包清单带上浏览器页签组件包 |
| 0321-D1100 | `apps/desktop/tests/prepare-package-set.spec.ts` | 桌面打包清单用例的插件名单带上浏览器页签组件包 |
| 0321-D1100 | `scripts/verify-package-readme-model-experience.ts` | 包 README 的模型体验检查登记浏览器页签组件包：只做浏览器导航，访问的内容不进模型请求 |
| 0321-D1087 | `packages/api/terminal-controller/tests/controller.spec.ts` | 会话与目录归属互不可达的用例挪到这里，复用现成的假 Agent |
| 0321-D1087 | `packages/api/terminal-controller/tests/directory.spec.ts` | 上面那条用例移走，不再新增对 unknown 的硬转 |
| 0321-D1140 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 归档时间查询改成 owner-only：查看者的角色里从来没有它，分类表对不上使策略一加载就抛错 |
| 0321-D1140 | `packages/experimental/liveshare/tests/viewer-access-policy.spec.ts` | 查看者查归档时间被拒的用例；整份用例从加载就抛错恢复成能跑 |
| 0321-D1140 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 归档时间被拒时客户端照常列出、不报错的用例 |
| 0321-D1141 | `packages/core/session/package.json` | 目录归属的键（代替会话身份）挪到会话包这一处，终端和文件共用 |
| 0321-D1141 | `packages/core/session/src/directory-place.ts` | 目录归属的键（代替会话身份）挪到会话包这一处，终端和文件共用 |
| 0321-D1141 | `packages/core/session/tests/directory-place.spec.ts` | 目录归属的键（代替会话身份）挪到会话包这一处，终端和文件共用 |
| 0321-D1141 | `packages/core/session/README.md` | 目录归属的键（代替会话身份）挪到会话包这一处，终端和文件共用 |
| 0321-D1141 | `packages/core/session/README.zh.md` | 目录归属的键（代替会话身份）挪到会话包这一处，终端和文件共用 |
| 0321-D1141 | `packages/core/session/README.i18n.yaml` | 目录归属的键（代替会话身份）挪到会话包这一处，终端和文件共用 |
| 0321-D1141 | `tsconfig.base.json` | 会话包目录归属入口的源码路径映射 |
| 0321-D1141 | `packages/api/terminal-controller/src/index.ts` | 改用会话包里的目录归属，删掉自己那份 |
| 0321-D1141 | `packages/api/terminal-controller/src/client/index.ts` | 改用会话包里的目录归属，删掉自己那份 |
| 0321-D1141 | `packages/api/terminal-controller/tests/controller.spec.ts` | 改用会话包里的目录归属，删掉自己那份 |
| 0321-D1141 | `packages/api/terminal-controller/tests/directory.spec.ts` | 改用会话包里的目录归属，删掉自己那份 |
| 0321-D1141 | `packages/api/terminal-controller/tests/start.client.spec.ts` | 改用会话包里的目录归属，删掉自己那份 |
| 0321-D1141 | `packages/api/workspace-files/src/index.ts` | 远程调用可以用目录作归属读本机文件；给别的宿主服务的 scopeOf 仍只认会话 |
| 0321-D1141 | `packages/api/workspace-files/tests/directory-scope.spec.ts` | 远程调用可以用目录作归属读本机文件；给别的宿主服务的 scopeOf 仍只认会话 |
| 0321-D1141 | `packages/api/workspace-files/README.md` | 远程调用可以用目录作归属读本机文件；给别的宿主服务的 scopeOf 仍只认会话 |
| 0321-D1141 | `packages/api/workspace-files/README.zh.md` | 远程调用可以用目录作归属读本机文件；给别的宿主服务的 scopeOf 仍只认会话 |
| 0321-D1141 | `packages/api/workspace-files/README.i18n.yaml` | 远程调用可以用目录作归属读本机文件；给别的宿主服务的 scopeOf 仍只认会话 |
| 0321-D1141 | `packages/experimental/liveshare/tests/viewer-access-policy.spec.ts` | 查看者拿目录归属读文件、列目录、转 Office 全被拒的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/TextPreview.tsx` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/PreviewFrame.tsx` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/SidebarPreview.tsx` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/index.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/face.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/store.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/document/contract.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/office/OfficeBody.tsx` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/office/face.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/office/index.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/pdf/index.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/image/index.ts` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/image/ImageBody.tsx` | 预览正文改成可复用的工厂 document.preview，渲染器的插槽不再绑对话，画布的文件页签能直接画；侧栏自己的导航树、右键菜单、目录移交留在侧栏那层 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/client/source/index.ts` | 加 sidebar 配置：关掉就不登记侧栏页签类型和通用设置里的开关，只留渲染器 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/index.ts` | 加 sidebar 配置：关掉就不登记侧栏页签类型和通用设置里的开关，只留渲染器 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/src/types.ts` | 加 sidebar 配置：关掉就不登记侧栏页签类型和通用设置里的开关，只留渲染器 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/README.md` | 说明 document.preview 工厂和 sidebar 配置 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/README.zh.md` | 说明 document.preview 工厂和 sidebar 配置 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/README.i18n.yaml` | 说明 document.preview 工厂和 sidebar 配置 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/apply.client.spec.ts` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/code-registration.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/face.client.spec.ts` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/fixtures.client.ts` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/html-body.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/image-registration.client.spec.ts` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/markdown-registration.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/office-registration.client.spec.ts` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/pdf-registration.client.spec.ts` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/renderer-loading.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/source-fallback.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/source-registration.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/text-preview.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/client/ui-sidebar-documentpreview/tests/sidebar-preview.client.spec.tsx` | 跟着工厂和插槽范围改的用例 |
| 0321-D1142 | `packages/experimental/client-ui-office-frame-forwarding/tests/multi-view.client.spec.tsx` | 跟着 Office 读取接口去掉对话参数 |
| 0321-D1142 | `packages/client/ui-open-in-app/tests/browser-plugin.client.spec.ts` | 跟着预览的操作插槽改范围 |
| 0321-D1143 | `packages/api/workspace-controller/tests/model.client.spec.ts` | 归档时间用例过静态检查，断言不变 |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 树拆成两层：画一棵树的 NavigatorView 不再认对话，侧栏照旧包一层；多一个工厂 files.browser，给不属于任何对话的目录画树，搜索、监听、展开和滚动都沿用原来的 |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 树拆成两层：画一棵树的 NavigatorView 不再认对话，侧栏照旧包一层；多一个工厂 files.browser，给不属于任何对话的目录画树，搜索、监听、展开和滚动都沿用原来的 |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/client/face.ts` | 树拆成两层：画一棵树的 NavigatorView 不再认对话，侧栏照旧包一层；多一个工厂 files.browser，给不属于任何对话的目录画树，搜索、监听、展开和滚动都沿用原来的 |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/client/index.ts` | 树拆成两层：画一棵树的 NavigatorView 不再认对话，侧栏照旧包一层；多一个工厂 files.browser，给不属于任何对话的目录画树，搜索、监听、展开和滚动都沿用原来的 |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/index.ts` | 加 sidebar 配置：关掉就不登记右侧栏的文件页、预览旁的导航栏和 ⌘P，只留树和 files.browser |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/types.ts` | 加 sidebar 配置：关掉就不登记右侧栏的文件页、预览旁的导航栏和 ⌘P，只留树和 files.browser |
| 0321-D1144 | `packages/client/ui-sidebar-files/package.json` | 加 sidebar 配置：关掉就不登记右侧栏的文件页、预览旁的导航栏和 ⌘P，只留树和 files.browser |
| 0321-D1144 | `packages/client/ui-sidebar-files/tsconfig.json` | 加 sidebar 配置：关掉就不登记右侧栏的文件页、预览旁的导航栏和 ⌘P，只留树和 files.browser |
| 0321-D1144 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 行高、圆角、间距、底色和图标色可以由外面的容器用 --files-row-* 定，不给就是原来的样子 |
| 0321-D1144 | `packages/client/ui-sidebar-files/README.md` | 说明 files.browser 工厂和 sidebar 配置 |
| 0321-D1144 | `packages/client/ui-sidebar-files/README.zh.md` | 说明 files.browser 工厂和 sidebar 配置 |
| 0321-D1144 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 说明 files.browser 工厂和 sidebar 配置 |
| 0321-D1144 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | files.browser 和 sidebar 配置的用例；其余跟着 face 的入参改 |
| 0321-D1144 | `packages/client/ui-sidebar-files/tests/apply.client.spec.ts` | files.browser 和 sidebar 配置的用例；其余跟着 face 的入参改 |
| 0321-D1144 | `packages/client/ui-sidebar-files/tests/face.client.spec.ts` | files.browser 和 sidebar 配置的用例；其余跟着 face 的入参改 |
| 0321-D1144 | `packages/client/ui-sidebar-files/tests/mount.client.tsx` | files.browser 和 sidebar 配置的用例；其余跟着 face 的入参改 |
| 0321-D1144 | `packages/client/ui-sidebar-files/tests/navigation.client.spec.tsx` | files.browser 和 sidebar 配置的用例；其余跟着 face 的入参改 |
| 0321-D1144 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | files.browser 和 sidebar 配置的用例；其余跟着 face 的入参改 |
| 0321-D1145 | `apps/desktop-host/package.json` | 桌面主机依赖目录树、文件两个组件包 |
| 0321-D1145 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面打包清单带上目录树、文件两个组件包 |
| 0321-D1145 | `apps/desktop/tests/prepare-package-set.spec.ts` | 桌面打包清单用例的插件名单带上目录树、文件两个组件包 |
| 0321-D1145 | `scripts/verify-package-readme-model-experience.ts` | 包 README 的模型体验检查登记目录树、文件两个组件包 |
| 0321-D1145 | `scripts/gen-cordis-catalog.ts` | 客户端服务 ctx.files、ctx.editor 写进不投影的服务表，文档归各自的包 README |
| 0321-D1145 | `tsconfig.base.json` | 目录树、文件两个包和画布 tab-sessions、use-observed 两个入口的源码路径映射 |
| 0321-D1145 | `tsconfig.client.json` | 目录树、文件两个包登记进客户端类型检查 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/src/client/SummaryPreview.tsx` | 压缩摘要页签只声明自己用到的入参 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/tests/face.client.spec.ts` | 用例的类型跟上全局范围的插槽，去掉已经没有的对话入参 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/tests/fixtures.client.ts` | 用例的类型跟上全局范围的插槽，去掉已经没有的对话入参 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/tests/html-body.client.spec.tsx` | 用例的类型跟上全局范围的插槽，去掉已经没有的对话入参 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/tests/image-body.client.spec.tsx` | 用例的类型跟上全局范围的插槽，去掉已经没有的对话入参 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/tests/source-fallback.client.spec.tsx` | 用例的类型跟上全局范围的插槽，去掉已经没有的对话入参 |
| 0321-D1146 | `packages/client/ui-sidebar-documentpreview/tests/text-preview.client.spec.tsx` | 用例的类型跟上全局范围的插槽，去掉已经没有的对话入参 |
| 0321-D1120 | `packages/client/ui-theme/tests/color-tokens.client.spec.ts` | 从主题变量推出来的颜色（`oklch(from var(…) …)`）不算写死的颜色，三个通道全是数字的除外，那样变量不起作用；卡片边框流动线的五个色标都从一个令牌推 |
| 0321-D1147 | `packages/client/ui-sidebar-files/src/client/index.ts` | files.browser 缺存储实例属于装配错误，按规则标明 |
| 0321-D1147 | `packages/client/ui-sidebar-files/tests/apply.client.spec.ts` | 登记项的 inject 按两种作用范围写类型，不再强转 |
| 0321-D1147 | `packages/client/ui-sidebar-documentpreview/tests/fixtures.client.ts` | 插槽替身的嵌套三元拆成分支 |
| 0321-D1148 | `scripts/package-dependency-policy.ts` | 会话包的 directory-place 是路径上的纯函数，归进依赖规则的安全一类 |
| 0321-D1148 | `packages/client/ui-sidebar-files/README.md` | 概述压到 100 词以内 |
| 0321-D1148 | `packages/client/ui-sidebar-files/README.zh.md` | 概述压到 100 词以内 |
| 0321-D1148 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 概述压到 100 词以内 |
| 0321-D1149 | `packages/api/terminal-controller/package.json` | 运行时要用会话包的目录归属函数，从开发依赖改成正式依赖 |
| 0321-D1149 | `packages/api/workspace-files/package.json` | 运行时要用会话包的目录归属函数，从开发依赖改成正式依赖 |
| 0321-D1150 | `packages/client/ui-chat/src/client/chat/compaction-preview.ts` | 压缩行能不能点改看有没有登记 compaction-summary 页签，不看文件预览服务在不在：画布启用了预览但没有摘要页签，原来点了打不开 |
| 0321-D1150 | `packages/client/ui-chat/tests/apply-inject.client.spec.tsx` | 压缩行跟着摘要页签登记走的用例，加一条有预览、没登记摘要页签时不可点 |
| 0321-D1150 | `packages/client/ui-chat/README.md` | 压缩行什么时候禁用，照新的判断写 |
| 0321-D1150 | `packages/client/ui-chat/README.zh.md` | 压缩行什么时候禁用，照新的判断写 |
| 0321-D1150 | `packages/client/ui-chat/README.i18n.yaml` | 压缩行什么时候禁用，照新的判断写 |
| 0321-D1151 | `packages/client/ui-chat/tests/apply-inject.client.spec.tsx` | 页签登记替身的嵌套三元拆成分支 |
| 0321-D1200 | `packages/client/ui-primitives/src/client/FileTypeIcon.tsx` | 文件图标的口子：登记一个图片来源后，所有 FileTypeIcon 都从它画，撤掉回到原来的；能按名字画文件夹 |
| 0321-D1200 | `packages/client/ui-primitives/src/client/file-icon-source.ts` | 文件图标的口子：登记一个图片来源后，所有 FileTypeIcon 都从它画，撤掉回到原来的；能按名字画文件夹 |
| 0321-D1200 | `packages/client/ui-primitives/src/client/index.ts` | 文件图标的口子：登记一个图片来源后，所有 FileTypeIcon 都从它画，撤掉回到原来的；能按名字画文件夹 |
| 0321-D1200 | `packages/client/ui-primitives/README.i18n.yaml` | 说明文件图标的口子 |
| 0321-D1200 | `packages/client/ui-primitives/README.md` | 说明文件图标的口子 |
| 0321-D1200 | `packages/client/ui-primitives/README.zh.md` | 说明文件图标的口子 |
| 0321-D1200 | `packages/client/ui-sidebar-documentpreview/src/client/TextPreview.tsx` | 文件图标改传路径，图标来源才看得到名字 |
| 0321-D1200 | `packages/client/ui-sidebar-documentpreview/src/client/TextTitle.tsx` | 文件图标改传路径，图标来源才看得到名字 |
| 0321-D1200 | `packages/client/ui-sidebar-documentpreview/src/client/office/OfficeBody.tsx` | 文件图标改传路径，图标来源才看得到名字 |
| 0321-D1201 | `packages/fs/fs/src/index.ts` | 加 scanDir、describeEntries，大目录先列名字、只看要显示的那些；默认由 listDir 得出 |
| 0321-D1201 | `packages/fs/fs/src/types.ts` | 加 scanDir、describeEntries，大目录先列名字、只看要显示的那些；默认由 listDir 得出 |
| 0321-D1201 | `packages/fs/fs/tests/directory-defaults.spec.ts` | 两个方法的默认实现的用例 |
| 0321-D1201 | `packages/fs/fs/README.i18n.yaml` | 说明两个新方法 |
| 0321-D1201 | `packages/fs/fs/README.md` | 说明两个新方法 |
| 0321-D1201 | `packages/fs/fs/README.zh.md` | 说明两个新方法 |
| 0321-D1201 | `packages/fs/fs-local/src/directory.ts` | 重写两个方法；文件夹监听改用一个 fs.watch，原来给每个子项各开一个，一千项要 226 毫秒 |
| 0321-D1201 | `packages/fs/fs-local/src/index.ts` | 重写两个方法；文件夹监听改用一个 fs.watch，原来给每个子项各开一个，一千项要 226 毫秒 |
| 0321-D1201 | `packages/fs/fs-local/tests/watch.spec.ts` | 文件夹监听的用例跟上 |
| 0321-D1201 | `packages/fs/fs-local/README.i18n.yaml` | 说明文件夹监听的做法 |
| 0321-D1201 | `packages/fs/fs-local/README.md` | 说明文件夹监听的做法 |
| 0321-D1201 | `packages/fs/fs-local/README.zh.md` | 说明文件夹监听的做法 |
| 0321-D1201 | `docs/subsystems/filesystem.i18n.yaml` | 登记两个新类型和两个新方法 |
| 0321-D1201 | `docs/subsystems/filesystem.md` | 登记两个新类型和两个新方法 |
| 0321-D1201 | `docs/subsystems/filesystem.zh.md` | 登记两个新类型和两个新方法 |
| 0321-D1201 | `scripts/type-equiv.manifest.json` | 两个新类型的文档核对 |
| 0321-D1202 | `packages/api/workspace-files/src/index.ts` | list 改成逐页的流，去掉两千项的截断；条目带修改时间、链接、只读和只有一个子目录的链；排序规矩两端共用 |
| 0321-D1202 | `packages/api/workspace-files/src/listing.ts` | list 改成逐页的流，去掉两千项的截断；条目带修改时间、链接、只读和只有一个子目录的链；排序规矩两端共用 |
| 0321-D1202 | `packages/api/workspace-files/src/order.ts` | list 改成逐页的流，去掉两千项的截断；条目带修改时间、链接、只读和只有一个子目录的链；排序规矩两端共用 |
| 0321-D1202 | `packages/api/workspace-files/src/types.ts` | list 改成逐页的流，去掉两千项的截断；条目带修改时间、链接、只读和只有一个子目录的链；排序规矩两端共用 |
| 0321-D1202 | `packages/api/workspace-files/tests/binary-rpc.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/changes.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/directory-scope.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/harness.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/list.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/order.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/scope.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/tests/search-rg.spec.ts` | 用例跟上逐页的流，加排序和分页的用例 |
| 0321-D1202 | `packages/api/workspace-files/README.i18n.yaml` | 导出排序规矩，说明跟上 |
| 0321-D1202 | `packages/api/workspace-files/README.md` | 导出排序规矩，说明跟上 |
| 0321-D1202 | `packages/api/workspace-files/README.zh.md` | 导出排序规矩，说明跟上 |
| 0321-D1202 | `packages/api/workspace-files/package.json` | 导出排序规矩，说明跟上 |
| 0321-D1202 | `packages/api/workspace-files/tsconfig.client.json` | 导出排序规矩，说明跟上 |
| 0321-D1202 | `packages/api/workspace-files/tsconfig.host.json` | 导出排序规矩，说明跟上 |
| 0321-D1202 | `docs/subsystems/workspace.md` | list 的签名跟上 |
| 0321-D1202 | `docs/subsystems/workspace.zh.md` | list 的签名跟上 |
| 0321-D1202 | `scripts/gen-cordis-catalog.ts` | 登记列目录的两个类型、文件系统的两个类型和 ctx.fileIcons |
| 0321-D1202 | `packages/client/ui-deliverables/tests/present-open.host.spec.ts` | 用例去掉已删的 maxEntries 配置 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/face.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/index.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/locales.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/search-preferences.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/search-rules.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/search-tree.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/store.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/tree-keys.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/tree-selection.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/index.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/src/types.ts` | 行拍平后只画看得见的；加排序、紧凑文件夹、多选、整套键盘、粘性上级；files.browser 能给位置、菜单对象和控件；隐藏文件默认显不显示可配 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/apply.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/directory-node.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/face.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/file-tree.client.spec.tsx` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/files-body.client.spec.tsx` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/files-navigator.client.spec.tsx` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/mount.client.tsx` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/scripted-list.client.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/search-tree.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/search.client.spec.tsx` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/store.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/tree-selection.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/tests/workspace-tree.client.spec.ts` | 用例跟上逐页的流和新的键盘，加行表、选中的用例 |
| 0321-D1202 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 依赖和说明跟上 |
| 0321-D1202 | `packages/client/ui-sidebar-files/README.md` | 依赖和说明跟上 |
| 0321-D1202 | `packages/client/ui-sidebar-files/README.zh.md` | 依赖和说明跟上 |
| 0321-D1202 | `packages/client/ui-sidebar-files/package.json` | 依赖和说明跟上 |
| 0321-D1203 | `tsconfig.base.json` | ui-brand 的 file-icons 入口的源码路径映射 |
| 0321-D1205 | `packages/client/tsdown.client.ts` | workspace-files 的 order 是纯函数，放进可以内联的名单 |
| 0321-D1206 | `packages/api/workspace-files/src/never-listed.ts` | 版本控制目录的名单单独一份，Host 搜索和目录树共用 |
| 0321-D1206 | `packages/api/workspace-files/src/search.ts` | 版本控制目录的名单单独一份，Host 搜索和目录树共用 |
| 0321-D1206 | `packages/api/workspace-files/package.json` | 导出这份名单 |
| 0321-D1206 | `packages/api/workspace-files/tsconfig.client.json` | 导出这份名单 |
| 0321-D1206 | `packages/api/workspace-files/tsconfig.host.json` | 导出这份名单 |
| 0321-D1206 | `packages/client/tsdown.client.ts` | 名单可以内联进前端包 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/face.ts` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/search-rules.ts` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/store.ts` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/tree-keys.ts` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | 一层已经按要的顺序列出就不再排，十万项省 0.4 秒；不列的名字由调用方给，DeepSeek 的文件页照旧列 .git；粘性上级和键盘不再复制整张行表；重新画出来时留在原来的位置；调用方能问选中了什么 |
| 0321-D1206 | `packages/client/ui-sidebar-files/tests/face.client.spec.ts` | 假后端照要求的顺序给条目；加不重排、不列的名字、选中项的用例 |
| 0321-D1206 | `packages/client/ui-sidebar-files/tests/files-navigator.client.spec.tsx` | 假后端照要求的顺序给条目；加不重排、不列的名字、选中项的用例 |
| 0321-D1206 | `packages/client/ui-sidebar-files/tests/scripted-list.client.ts` | 假后端照要求的顺序给条目；加不重排、不列的名字、选中项的用例 |
| 0321-D1206 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 假后端照要求的顺序给条目；加不重排、不列的名字、选中项的用例 |
| 0321-D1206 | `packages/client/ui-sidebar-files/tests/workspace-tree.client.spec.ts` | 假后端照要求的顺序给条目；加不重排、不列的名字、选中项的用例 |
| 0321-D1206 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 说明跟上 |
| 0321-D1206 | `packages/client/ui-sidebar-files/README.md` | 说明跟上 |
| 0321-D1206 | `packages/client/ui-sidebar-files/README.zh.md` | 说明跟上 |
| 0321-D1206 | `tsconfig.base.json` | 名单入口的源码路径映射 |
| 0321-D1208 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 按键打开选中的几个文件只调用一次，调用方才能先问 |
| 0321-D1208 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 按键打开选中的几个文件只调用一次，调用方才能先问 |
| 0321-D1208 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 按键打开选中的几个文件只调用一次，调用方才能先问 |
| 0321-D1208 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 用例跟上 |
| 0321-D1208 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 说明跟上 |
| 0321-D1208 | `packages/client/ui-sidebar-files/README.md` | 说明跟上 |
| 0321-D1208 | `packages/client/ui-sidebar-files/README.zh.md` | 说明跟上 |
| 0321-D1209 | `packages/client/ui-sidebar-files/tests/file-tree.client.spec.tsx` | 按键打开选中的几个文件时一次交给调用方 |
| 0321-D1210 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 粘性上级算上滚动容器的内边距，上面不再露出半行 |
| 0321-D1210 | `packages/client/ui-sidebar-files/src/client/FilesBody.module.css` | 粘性上级算上滚动容器的内边距，上面不再露出半行 |
| 0321-D1211 | `tsconfig.base.json` | 组件的 types 入口的源码路径映射 |
| 0321-D1211 | `tsconfig.client.json` | 组件拆成前后两半 |
| 0321-D1211 | `tsconfig.host.json` | 组件的后端半边登记进主机类型检查 |
| 0321-D1211 | `scripts/gen-doc-graphs.ts` | 写文件服务登记进服务图 |
| 0321-D1390 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 细线半像素，焦点圈用共用色，选中行的悬停样式只给能悬停的设备 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/face.ts` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/store.ts` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/tree-keys.ts` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 文件树加改名和新建的名字行、变暗的项、由拥有者选中并滚到、展开指定文件夹、结束搜索；不传时和原来一样 |
| 0321-D1213 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 名字行、回车改名、变暗、选中和展开的用例 |
| 0321-D1213 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 名字行、回车改名、变暗、选中和展开的用例 |
| 0321-D1213 | `packages/client/ui-sidebar-files/tests/tree-selection.client.spec.ts` | 名字行、回车改名、变暗、选中和展开的用例 |
| 0321-D1216 | `scripts/gen-cordis-catalog.ts` | 写文件服务登记进服务目录 |
| 0321-D1216 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 文件树的名字行、变暗、控制项写进说明 |
| 0321-D1216 | `packages/client/ui-sidebar-files/README.md` | 文件树的名字行、变暗、控制项写进说明 |
| 0321-D1216 | `packages/client/ui-sidebar-files/README.zh.md` | 文件树的名字行、变暗、控制项写进说明 |
| 0321-D1216 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 去掉嵌套的三元，行为不变 |
| 0321-D1217 | `docs/capability-seams.i18n.yaml` | 写文件服务进关系图 |
| 0321-D1217 | `docs/capability-seams.md` | 写文件服务进关系图 |
| 0321-D1217 | `docs/capability-seams.zh.md` | 写文件服务进关系图 |
| 0321-D1217 | `docs/subsystems/workspace.md` | 写文件服务进工作区这一页 |
| 0321-D1217 | `docs/subsystems/workspace.zh.md` | 写文件服务进工作区这一页 |
| 0321-D1219 | `docs/subsystems/workspace.md` | 写文件服务的说明重新生成 |
| 0321-D1219 | `docs/subsystems/workspace.zh.md` | 写文件服务的说明重新生成 |
| 0321-D1221 | `packages/fs/fs-local/src/directory-watch.ts` | macOS 每次开关监听都会丢掉路上的事件，开关后把其余目录核一遍 |
| 0321-D1221 | `packages/fs/fs-local/src/directory.ts` | macOS 每次开关监听都会丢掉路上的事件，开关后把其余目录核一遍 |
| 0321-D1221 | `packages/fs/fs-local/src/index.ts` | macOS 每次开关监听都会丢掉路上的事件，开关后把其余目录核一遍 |
| 0321-D1221 | `packages/fs/fs-local/tests/directory-watch.spec.ts` | macOS 每次开关监听都会丢掉路上的事件，开关后把其余目录核一遍 |
| 0321-D1221 | `packages/client/ui-sidebar-files/src/client/directory-node.ts` | 读名单期间新打开的文件夹，不按这份旧名单关掉 |
| 0321-D1221 | `packages/client/ui-sidebar-files/tests/directory-node.client.spec.ts` | 读名单期间新打开的文件夹，不按这份旧名单关掉 |
| 0321-D1222 | `apps/desktop/src/host-files.ts` | 目录树把文件拖到访达、菜单里的粘贴，只有桌面应用做得到 |
| 0321-D1222 | `apps/desktop/src/ipc.ts` | 目录树把文件拖到访达、菜单里的粘贴，只有桌面应用做得到 |
| 0321-D1222 | `apps/desktop/src/main.ts` | 目录树把文件拖到访达、菜单里的粘贴，只有桌面应用做得到 |
| 0321-D1222 | `apps/desktop/src/preload-app.ts` | 目录树把文件拖到访达、菜单里的粘贴，只有桌面应用做得到 |
| 0321-D1222 | `apps/desktop/tests/host-files.spec.ts` | 目录树把文件拖到访达、菜单里的粘贴，只有桌面应用做得到 |
| 0321-D1223 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/README.md` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/README.zh.md` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/face.ts` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1223 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 文件夹颜色、落点、各行可拖、展开里面全部，由拥有者决定；不传时和原来一样 |
| 0321-D1224 | `docs/subsystems/workspace.md` | 写文件服务的新接口 |
| 0321-D1224 | `docs/subsystems/workspace.zh.md` | 写文件服务的新接口 |
| 0321-D1224 | `scripts/gen-cordis-catalog.ts` | 写文件服务的新类型归目录树组件说明 |
| 0321-D1226 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 落点的悬停样式包进 hover 媒体查询 |
| 0321-D1227 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 一次最多开 50 个文件夹，到上限后不再开，信号结束就停 |
| 0321-D1227 | `packages/client/ui-sidebar-files/README.md` | 一次最多开 50 个文件夹，到上限后不再开，信号结束就停 |
| 0321-D1227 | `packages/client/ui-sidebar-files/README.zh.md` | 一次最多开 50 个文件夹，到上限后不再开，信号结束就停 |
| 0321-D1227 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 一次最多开 50 个文件夹，到上限后不再开，信号结束就停 |
| 0321-D1227 | `packages/client/ui-sidebar-files/src/client/face.ts` | 一次最多开 50 个文件夹，到上限后不再开，信号结束就停 |
| 0321-D1227 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 一次最多开 50 个文件夹，到上限后不再开，信号结束就停 |
| 0321-D1228 | `docs/subsystems/workspace.md` | 写文件服务的接口变了 |
| 0321-D1228 | `docs/subsystems/workspace.zh.md` | 写文件服务的接口变了 |
| 0321-D1228 | `scripts/gen-cordis-catalog.ts` | 写文件服务的新类型归目录树组件说明 |
| 0321-D1229 | `packages/util/text-search/README.i18n.yaml` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/README.md` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/README.zh.md` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/package.json` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/src/file-names.ts` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/src/pinyin.ts` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/tests/file-names.spec.ts` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/util/text-search/tests/pinyin.spec.ts` | 文件名查找和拼音首字母：打的字怎么对上一条路径、几分、标哪几段；全局搜索和目录树共用 |
| 0321-D1229 | `packages/api/workspace-files/README.i18n.yaml` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/README.md` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/README.zh.md` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/package.json` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/src/index.ts` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/src/search-listing.ts` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/src/search.ts` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/src/types.ts` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/tests/search-rg.spec.ts` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/tests/search.spec.ts` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `packages/api/workspace-files/tsconfig.host.json` | 找文件名按匹配程度排、带命中的位置和总数；一次列出的清单留 5 秒给接着打的字用，没人等就停 |
| 0321-D1229 | `tsconfig.base.json` | 新的子路径导出指到源码 |
| 0321-D1230 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/README.md` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/README.zh.md` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/package.json` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/FindBar.module.css` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/FindBar.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/SearchSettings.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/face.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/index.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/locales.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/search-preferences.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/search-rules.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/search-tree.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/search-workspace.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/store.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/tree-keys.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/find-bar.client.spec.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/mount.client.tsx` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/search-fixture.client.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/store.client.spec.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/tree-selection.client.spec.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tests/workspace-tree.client.spec.ts` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1230 | `packages/client/ui-sidebar-files/tsconfig.json` | 目录树自己的查找条和高亮、直接打字定位、排除规则管整棵树、文件嵌套、按行上色和角标的口子、树的读屏标记；DSH 自己的侧栏不给这些就照旧 |
| 0321-D1231 | `packages/deliverables/workspace-changes/package.json` | `resolveGit` 从 `./git` 导出，文件组件看 Git 状态用同一个 git |
| 0321-D1231 | `packages/deliverables/workspace-changes/src/git.ts` | `resolveGit` 从 `./git` 导出，文件组件看 Git 状态用同一个 git |
| 0321-D1231 | `packages/deliverables/workspace-changes/src/index.ts` | `resolveGit` 从 `./git` 导出，文件组件看 Git 状态用同一个 git |
| 0321-D1232 | `scripts/gen-cordis-catalog.ts` | `ctx.fileFacts` 进能力目录和关系图，文件组件可以用 `resolveGit` |
| 0321-D1232 | `scripts/gen-doc-graphs.ts` | `ctx.fileFacts` 进能力目录和关系图，文件组件可以用 `resolveGit` |
| 0321-D1232 | `scripts/package-dependency-policy.ts` | `ctx.fileFacts` 进能力目录和关系图，文件组件可以用 `resolveGit` |
| 0321-D1232 | `docs/capability-seams.md` | `ctx.fileFacts` 进子系统说明和能力清单 |
| 0321-D1232 | `docs/subsystems/workspace.md` | `ctx.fileFacts` 进子系统说明和能力清单 |
| 0321-D1232 | `docs/subsystems/workspace.zh.md` | `ctx.fileFacts` 进子系统说明和能力清单 |
| 0321-D1233 | `docs/capability-seams.i18n.yaml` | `ctx.fileFacts` 进中文的能力清单 |
| 0321-D1233 | `docs/capability-seams.zh.md` | `ctx.fileFacts` 进中文的能力清单 |
| 0321-D1234 | `packages/api/workspace-files/README.i18n.yaml` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/README.md` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/README.zh.md` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/package.json` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/src/excluded-paths.ts` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/src/index.ts` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/src/search-listing.ts` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/src/search.ts` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/src/types.ts` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/tsconfig.client.json` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/api/workspace-files/tsconfig.host.json` | `normalizeRulePath` 挪到 `./excluded-paths`（浏览器和设置页共用一份）；`isListedAnew` 让刚改过文件的调用方不用留着的清单 |
| 0321-D1234 | `packages/client/tsdown.client.ts` | `./excluded-paths` 跟 `./never-listed` 一样可以内联进插件 |
| 0321-D1234 | `tsconfig.base.json` | 新的子路径导出指到源码 |
| 0321-D1235 | `packages/client/ui-sidebar-files/README.i18n.yaml` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/README.md` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/README.zh.md` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/FindBar.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/SearchSettings.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/face.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/search-rules.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/search-workspace.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/tree-keys.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/tree-selection.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/tests/command-rows.client.spec.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/tests/search-rules.client.spec.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1235 | `packages/client/ui-sidebar-files/tests/workspace-tree.client.spec.ts` | `TreeHandle` 由画着的行回答 commandEntries、entryAfter、focused；按键、右键、拖动、页签快捷键都用它，看不见的选中项不再被删；收着的嵌套文件放在 putAway；改了文件后 searchChanged 重查且不动选中；全部展开只开、只数树里列的 |
| 0321-D1237 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | `isShownEntry` 的参数不用解构，JSDoc 能逐个说明 |
| 0321-D1238 | `packages/deliverables/workspace-changes/src/git.ts` | `GitRunner` 不继承 GIT_DIR、GIT_WORK_TREE、GIT_INDEX_FILE、GIT_CEILING_DIRECTORIES、GIT_CONFIG_PARAMETERS，Host 从钩子里起来也读对仓库 |
| 0321-D1238 | `packages/deliverables/workspace-changes/tests/git.spec.ts` | `GitRunner` 不继承 GIT_DIR、GIT_WORK_TREE、GIT_INDEX_FILE、GIT_CEILING_DIRECTORIES、GIT_CONFIG_PARAMETERS，Host 从钩子里起来也读对仓库 |
| 0322-D30 | `packages/client/ui-chat/README.i18n.yaml` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/README.md` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/README.zh.md` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/src/client/chat/MessageItem.module.css` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/src/client/conversation-nodes/event-projection.ts` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/src/client/conversation-nodes/turn-error.ts` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/src/client/locale.ts` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D30 | `packages/client/ui-conversation/src/client/contract/records.ts` | 失败行在消息下面收着模型那边的原话（`original`），展开能看，有原话时不再显示错误码 |
| 0322-D31 | `packages/client/ui-chat/src/client/conversation-nodes/event-projection.ts` | 原话只由自己的会话来源带进来，DSH 不存；`LlmFailure` 写进会话记录，不为显示加字段 |
| 0321-D1240 | `packages/client/ui-primitives/README.i18n.yaml` | 文件图标的来源除了名字，还知道上一级目录叫什么 |
| 0321-D1240 | `packages/client/ui-primitives/README.md` | 文件图标的来源除了名字，还知道上一级目录叫什么 |
| 0321-D1240 | `packages/client/ui-primitives/README.zh.md` | 文件图标的来源除了名字，还知道上一级目录叫什么 |
| 0321-D1240 | `packages/client/ui-primitives/src/client/FileTypeIcon.tsx` | 文件图标的来源除了名字，还知道上一级目录叫什么 |
| 0321-D1240 | `packages/client/ui-primitives/src/client/file-icon-source.ts` | 文件图标的来源除了名字，还知道上一级目录叫什么 |
| 0321-D1240 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 树的行按完整路径要图标，上一级目录的名字也算数 |
| 0322-D33 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 紧凑的一行和钉在顶上的那一行，用最里面那层目录的图标，跟 VS Code 一样 |
| 0322-D33 | `packages/client/ui-sidebar-files/tests/file-tree.client.spec.tsx` | 紧凑的一行按最里面那层和它的上一级要图标 |
| 0322-D34 | `packages/client/ui-conversation/src/client/contract/draft-editor.ts` | 输入框自己能说一句提示、能收起一句提示 |
| 0322-D34 | `packages/client/ui-conversation/src/client/contract/input.ts` | 提示可以说明什么时候收：跟附件有关的、要用户看到的 |
| 0322-D34 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 输入框画面只收一份提示和收起它的动作，不再分横幅和提示两份 |
| 0322-D34 | `packages/client/ui-conversation/src/client/index.ts` | 导出提示的类型 |
| 0322-D34 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 附件没传完时的说明也走同一份提示 |
| 0322-D34 | `packages/client/ui-conversation/src/client/input/facade.ts` | 消息发出就收起发送前已有的提示，附件变了收起跟附件有关的，收起后重新挂上不再冒出来；写明收起的方法只收那一条 |
| 0322-D34 | `packages/client/ui-conversation/src/client/input/machine.ts` | 带附件的消息被拒时，那句话算跟附件有关 |
| 0322-D34 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 自己不再另存一份横幅，都放进会话的提示；重新挂上时补报的旧失败不顶掉要用户看到的 |
| 0322-D34 | `packages/client/ui-conversation/src/client/skeleton/InputBarView.tsx` | 默认画面照同一份提示画横幅；要用户看到的画成一行，带关闭 |
| 0322-D34 | `packages/client/ui-conversation/src/client/skeleton/InputBar.module.css` | 提示那一行的关闭按钮 |
| 0322-D34 | `packages/client/ui-conversation/tests/composer-history.client.spec.ts` | 夹具跟着改名 |
| 0322-D34 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 验证提示什么时候收、什么时候不收，补报的旧失败不顶掉要用户看到的 |
| 0321-D1241 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/README.md` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/README.zh.md` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/FilesBody.module.css` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/face.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/index.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/store.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/tree-keys.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/src/client/tree-selection.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/tests/command-rows.client.spec.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/tests/find-bar.client.spec.tsx` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1241 | `packages/client/ui-sidebar-files/tests/tree-selection.client.spec.ts` | 目录树的根有自己的一行：进同一张行表，画在搜索栏和滚动的部分上面，能展开收起，收起时不读；取代 files.browser 的 header |
| 0321-D1242 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 目录树的根画在别处的一行，对读屏仍归这棵树：条件不嵌套着写 |
| 0321-D1243 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 目录变了就重记从哪里开始；第一行菜单里的按键不归树 |
| 0321-D1243 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 目录变了就重记从哪里开始；第一行菜单里的按键不归树 |
| 0321-D1243 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 目录变了就重记从哪里开始；第一行菜单里的按键不归树 |
| 0321-D1244 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 根有自己一行的树，键盘回到树里时落在它原来那一行，没有就落在第一行 |
| 0321-D1244 | `packages/client/ui-sidebar-files/src/client/FilesBody.module.css` | 根有自己一行的树，键盘回到树里时落在它原来那一行，没有就落在第一行 |
| 0321-D1244 | `packages/client/ui-sidebar-files/src/client/face.ts` | 根有自己一行的树，键盘回到树里时落在它原来那一行，没有就落在第一行 |
| 0321-D1244 | `packages/client/ui-sidebar-files/tests/command-rows.client.spec.tsx` | 根有自己一行的树，键盘回到树里时落在它原来那一行，没有就落在第一行 |
| 0321-D1244 | `packages/client/ui-sidebar-files/tests/find-bar.client.spec.tsx` | 根有自己一行的树，键盘回到树里时落在它原来那一行，没有就落在第一行 |
| 0323-D40 | `packages/client/ui-conversation/src/client/apply.ts` | 草稿搬到另一个会话时，光标和选区一起搬 |
| 0323-D40 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 说明搬草稿连光标和选区一起搬 |
| 0323-D40 | `packages/client/ui-conversation/src/client/input/editor/runtime.ts` | 输入框能按位置放光标和选区 |
| 0323-D40 | `packages/client/ui-conversation/src/client/input/facade.ts` | 输入框能按位置放光标和选区 |
| 0323-D40 | `packages/client/ui-conversation/tests/apply-inject.client.spec.tsx` | 核对搬草稿后的光标、选区位置 |
| 0323-D43 | `packages/client/ui-workspace/src/client/WorkspacePicker.tsx` | 用户给出目录、登记工作区之前就告诉调用方，登记完或失败时再告诉一次 |
| 0323-D43 | `packages/client/ui-workspace/src/client/contract/slots.ts` | 选工作区的口子加 `onAdopting` |
| 0323-D43 | `packages/client/ui-workspace/tests/workspace-picker-factory.client.spec.tsx` | 核对登记成功、失败时调用方听到的 |
| 0323-D44 | `packages/experimental/liveshare/tests/viewer-share-not-writable-artifact.client.spec.tsx` | 运行中按回车默认是插话（决定 191），用例按新的按钮名找 |
| 0323-D45 | `packages/api/session-controller/README.i18n.yaml` | 同步翻译记录 |
| 0323-D45 | `packages/api/session-controller/README.md` | 说明命令统一执行的入口和「还没回来的命令」 |
| 0323-D45 | `packages/api/session-controller/README.zh.md` | 说明命令统一执行的入口和「还没回来的命令」 |
| 0323-D45 | `packages/api/session-controller/src/client/sessions/remotes.ts` | 命令执行的结果写成确切的类型 |
| 0323-D45 | `packages/api/session-controller/src/client/sessions/service.ts` | `ctx.sessionSources` 能执行命令、告诉哪些会话有命令还没回来 |
| 0323-D45 | `packages/api/session-controller/src/client/sessions/sources.ts` | 命令从一处执行，记下哪些会话有命令还没回来 |
| 0323-D45 | `packages/api/session-controller/tests/session-sources.client.spec.ts` | 核对有命令没回来的会话 |
| 0323-D45 | `packages/client/ui-commands/src/client/service.ts` | 斜杠命令改从 `ctx.sessionSources` 执行，算进还没回来的命令 |
| 0323-D45 | `packages/client/ui-commands/tests/service.client.spec.ts` | 替身跟着改 |
| 0323-D45 | `packages/client/ui-conversation/README.i18n.yaml` | 同步翻译记录 |
| 0323-D45 | `packages/client/ui-conversation/README.md` | 说明锁住发送、仍可打字 |
| 0323-D45 | `packages/client/ui-conversation/README.zh.md` | 说明锁住发送、仍可打字 |
| 0323-D45 | `packages/client/ui-conversation/src/client/apply.ts` | 锁上、解开时告诉输入框 |
| 0323-D45 | `packages/client/ui-conversation/src/client/contract/composer-blocks.ts` | 锁住输入框时可以只锁发送，字照常能打 |
| 0323-D45 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 锁的类型用同一个 |
| 0323-D45 | `packages/client/ui-conversation/src/client/input/blocks.ts` | 锁变了告诉登记的人，锁的范围变了也算 |
| 0323-D45 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 能不能粘贴看能不能打字 |
| 0323-D45 | `packages/client/ui-conversation/src/client/input/facade.ts` | 锁着时所有发送入口都不发，命令菜单也不动作 |
| 0323-D45 | `packages/client/ui-conversation/src/client/input/hub.ts` | 把锁的变化交给对应的输入框 |
| 0323-D45 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 注释跟上：锁着时只是不发送 |
| 0323-D45 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 只锁发送时字照常能打，按钮和附件仍锁着 |
| 0323-D45 | `packages/client/ui-conversation/tests/composer-blocks.client.spec.ts` | 核对锁的范围变了会重发、会告诉登记的人 |
| 0323-D45 | `packages/client/ui-conversation/tests/composer-history.client.spec.ts` | 替身加能不能打字 |
| 0323-D45 | `packages/client/ui-conversation/tests/reference-insertion.client.spec.ts` | 核对锁着时怎么发都不发、命令菜单不动作，解开也不自动发 |
| 0323-D45 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 核对锁着时字能打、回车和按钮都不发 |
| 0323-D45 | `packages/client/ui-plan/src/client/index.ts` | 关掉计划的按钮改从 `ctx.sessionSources` 执行，算进还没回来的命令 |
| 0323-D45 | `packages/client/ui-plan/tests/browser-plugin.client.spec.ts` | 替身和声明的服务跟着改 |
| 0327-D21 | `packages/api/workspace-files/README.i18n.yaml` | 同步翻译记录 |
| 0327-D21 | `packages/api/workspace-files/README.md` | 说明列目录和监听都带目录版本 |
| 0327-D21 | `packages/api/workspace-files/README.zh.md` | 说明列目录和监听都带目录版本 |
| 0327-D21 | `packages/api/workspace-files/src/changes.ts` | 监听就位时告诉目录此刻的版本 |
| 0327-D21 | `packages/api/workspace-files/src/index.ts` | 列目录的每一页带读取前的目录版本 |
| 0327-D21 | `packages/api/workspace-files/src/types.ts` | 列目录的一页和监听就位的一帧加版本 |
| 0327-D21 | `packages/api/workspace-files/tests/changes.spec.ts` | 核对两个版本相同就没漏变化、不同就是变过 |
| 0327-D21 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 同步翻译记录 |
| 0327-D21 | `packages/client/ui-sidebar-files/README.md` | 说明列目录不等监听、超过 300 毫秒才显示正在加载 |
| 0327-D21 | `packages/client/ui-sidebar-files/README.zh.md` | 说明列目录不等监听、超过 300 毫秒才显示正在加载 |
| 0327-D21 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 正在列的目录分「马上就来」和「慢」两种 |
| 0327-D21 | `packages/client/ui-sidebar-files/src/client/directory-node.ts` | 点开就列目录，不等监听就位；中间变过才再列一次 |
| 0327-D21 | `packages/client/ui-sidebar-files/src/client/face.ts` | 列目录超过 300 毫秒才说慢，版本一起交给目录节点 |
| 0327-D21 | `packages/client/ui-sidebar-files/src/client/store.ts` | 记下哪一层列得慢 |
| 0327-D21 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 马上就来的不画「加载中」 |
| 0327-D21 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | 马上就来的不画「加载中」 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/directory-node.client.spec.ts` | 核对点开就列、监听就位后不重列、中间变过才重列 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/face.client.spec.ts` | 核对 300 毫秒以后才算慢 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/file-tree.client.spec.tsx` | 用例跟着改 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/files-body.client.spec.tsx` | 核对马上就来的不画「加载中」 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/scripted-list.client.ts` | 替身带目录版本 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/scripted-watch.client.ts` | 替身带目录版本 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 用例跟着改 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/watch.client.spec.ts` | 用例跟着改 |
| 0327-D21 | `packages/client/ui-sidebar-files/tests/workspace-tree.client.spec.ts` | 用例跟着改 |
| 0327-D21 | `packages/fs/fs-local/README.i18n.yaml` | 同步翻译记录 |
| 0327-D21 | `packages/fs/fs-local/README.md` | 说明 Mac 上监听过一会儿才结束，一次一个 |
| 0327-D21 | `packages/fs/fs-local/README.zh.md` | 说明 Mac 上监听过一会儿才结束，一次一个 |
| 0327-D21 | `packages/fs/fs-local/src/directory-watch.ts` | Mac 上结束一个监听会堵住整个后台，改成过一秒再结束、一次一个 |
| 0327-D21 | `packages/fs/fs-local/tests/directory-watch.spec.ts` | 核对晚结束、一次一个，期间别的目录照样有通知 |
| 0327-D21 | `docs/subsystems/workspace.md` | 由 gen-cordis-catalog 生成：列目录和监听带目录版本 |
| 0327-D21 | `docs/subsystems/workspace.zh.md` | 由 gen-cordis-catalog 生成：列目录和监听带目录版本 |
| 0327-DL7 | `packages/subprocess/subprocess/src/types.ts` | 说明 shell 是否正停在空提示符前 |
| 0327-DL7 | `packages/subprocess/subprocess/README.md` | 说明 atPrompt |
| 0327-DL7 | `packages/subprocess/subprocess/README.zh.md` | 说明 atPrompt |
| 0327-DL7 | `packages/subprocess/subprocess/README.i18n.yaml` | 中英配对记录 |
| 0327-DL7 | `packages/subprocess/subprocess-local/src/shell-activity.ts` | 从 shell 自己的记录认出空提示符 |
| 0327-DL7 | `packages/subprocess/subprocess-local/src/terminal.ts` | 前台是 shell 自己时才算停在提示符前 |
| 0327-DL7 | `packages/subprocess/subprocess-local/tests/shell-activity.spec.ts` | 有信号处理函数时仍认得出提示符，输入后失效 |
| 0327-DL7 | `packages/ssh/ssh/src/schemas.ts` | 远程终端的观察结果带上提示符事实 |
| 0327-DL7 | `packages/api/terminal-controller/src/types.ts` | 创建请求可带待确认的一行，终端信息给出没写进去的原文 |
| 0327-DL7 | `packages/api/terminal-controller/src/terminal.ts` | 等提示符、以粘贴写入、10 秒后放弃 |
| 0327-DL7 | `packages/api/terminal-controller/src/index.ts` | 校验并交给终端 |
| 0327-DL7 | `packages/api/terminal-controller/src/client/index.ts` | 启动参数带上这一行，并回答哪些文字能填 |
| 0327-DL7 | `packages/api/terminal-controller/src/client/model.ts` | 随创建请求发送这一行 |
| 0327-DL7 | `packages/api/terminal-controller/tests/prefill.spec.ts` | 真 zsh、bash：启动提问、长命令、没有提示符 |
| 0327-DL7 | `packages/api/terminal-controller/tests/start.client.spec.ts` | 这一行随创建请求送到，拒绝的字符 |
| 0327-DL7 | `packages/api/terminal-controller/README.md` | 说明 prefill |
| 0327-DL7 | `packages/api/terminal-controller/README.zh.md` | 说明 prefill |
| 0327-DL7 | `packages/api/terminal-controller/README.i18n.yaml` | 中英配对记录 |
| 0327-DL8 | `packages/client/ui-primitives/src/client/markdown/literal-links.ts` | 从原文认出完整的网址、IP 加端口和带行号的路径 |
| 0327-DL8 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 正文和行内代码用同一套识别，不做百分号解码 |
| 0327-DL8 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 按整行认再套颜色，相对路径按命令目录拼 |
| 0327-DL8 | `packages/client/ui-primitives/tests/literal-links.client.spec.tsx` | 识别规则、目录、颜色和超长行 |
| 0327-DL8 | `packages/client/ui-primitives/README.md` | 说明识别规则 |
| 0327-DL8 | `packages/client/ui-primitives/README.zh.md` | 说明识别规则 |
| 0327-DL8 | `packages/client/ui-primitives/README.i18n.yaml` | 中英配对记录 |
| 0327-DL9 | `packages/client/ui-plan/src/client/PlanPreview.tsx` | 接收没有正文时的说明 |
| 0327-DL9 | `packages/client/ui-plan/tests/plan-preview.client.spec.tsx` | 没有正文时显示放它的一方给的说明 |
| 0327-D22 | `apps/desktop/README.i18n.yaml` | 同步翻译记录 |
| 0327-D22 | `apps/desktop/README.md` | 说明浏览器页签接受证书的规矩 |
| 0327-D22 | `apps/desktop/README.zh.md` | 说明浏览器页签接受证书的规矩 |
| 0327-D22 | `apps/desktop/package.json` | 加测试用的 selfsigned，用来自己签发证书 |
| 0327-D22 | `apps/desktop/src/browser-certificates.ts` | 新文件：用户接受过的证书，按主机加端口记指纹，存在本机 |
| 0327-D22 | `apps/desktop/src/browser-guests.ts` | 证书不受信任时拦下，只放行用户为这个网站接受过的那一张 |
| 0327-D22 | `apps/desktop/src/ipc.ts` | 加接受证书的通道 |
| 0327-D22 | `apps/desktop/src/main.ts` | 接受证书只听主窗口自己的页面 |
| 0327-D22 | `apps/desktop/src/preload-browser.ts` | 浏览器桥加接受证书 |
| 0327-D22 | `apps/desktop/tests/browser-certificates.e2e.ts` | 新文件：真 Electron 里走一遍拦下、接受、换证书、别的主机 |
| 0327-D22 | `apps/desktop/tests/browser-certificates.spec.ts` | 新文件：核对记录的读写和坏文件 |
| 0327-D22 | `apps/desktop/tests/fixtures/browser-certificates-smoke.mjs` | 新文件：上面那条用例的 Electron 程序 |
| 0327-D22 | `apps/desktop/tests/keyboard.spec.ts` | 构造参数跟着改 |
| 0327-D22 | `packages/client/ui-sidebar-browser/src/types.ts` | 浏览器桥加接受证书 |
| 0327-D22 | `packages/client/ui-sidebar-browser/tests/apply.client.spec.ts` | 替身跟着改 |
| 0327-D22 | `packages/client/ui-sidebar-browser/tests/electron-frame.client.spec.ts` | 替身跟着改 |
| 0327-D22 | `packages/client/ui-sidebar-browser/tests/electron-harness.client.ts` | 替身跟着改 |
| 0327-D23 | `packages/client/ui-sidebar-files/src/client/directory-node.ts` | 列目录失败时监听刚好就位的，再列一次 |
| 0327-D23 | `packages/client/ui-sidebar-files/tests/directory-node.client.spec.ts` | 核对失败那一瞬的变化不漏、不会一直重列 |
| 0327-D23 | `packages/client/ui-sidebar-files/tests/face.client.spec.ts` | 用例跟着改 |
| 0327-D23 | `packages/client/ui-sidebar-files/tests/files-body.client.spec.tsx` | 用例跟着改 |
| 0327-D24 | `apps/desktop/README.i18n.yaml` | 同步翻译记录 |
| 0327-D24 | `apps/desktop/README.md` | 说明证书按主机放行一周、撤回、HSTS |
| 0327-D24 | `apps/desktop/README.zh.md` | 说明证书按主机放行一周、撤回、HSTS |
| 0327-D24 | `apps/desktop/src/browser-certificates.ts` | 按主机记几张证书，连错误类型和到期时刻一起记，能撤回 |
| 0327-D24 | `apps/desktop/src/browser-guests.ts` | 每次拦截一个一次性编号；接受要有真的按键；撤回和过期时关连接；HSTS 不放行 |
| 0327-D24 | `apps/desktop/src/browser-refusals.ts` | 新文件：告诉界面的证书内容，名字当纯文本清理 |
| 0327-D24 | `apps/desktop/src/browser-strict-hosts.ts` | 新文件：用一个不出本机的请求问主机是不是 HSTS |
| 0327-D24 | `apps/desktop/src/ipc.ts` | 加问拦截、问放行、撤回三个通道 |
| 0327-D24 | `apps/desktop/src/main.ts` | 这几个通道只听主窗口自己的页面 |
| 0327-D24 | `apps/desktop/src/preload-browser.ts` | 浏览器桥加问拦截、问放行、撤回 |
| 0327-D24 | `apps/desktop/tests/browser-certificates.e2e.ts` | 真 Electron 里加验 HSTS、撤回、过期、一次性编号、两个页签、wss 和 iframe |
| 0327-D24 | `apps/desktop/tests/browser-certificates.spec.ts` | 核对一周、几张、错误类型、撤回、时钟拨回 |
| 0327-D24 | `apps/desktop/tests/browser-refusals.spec.ts` | 新文件：核对告诉界面的证书内容 |
| 0327-D24 | `apps/desktop/tests/fixtures/browser-certificates-smoke.mjs` | 上面那条用例的 Electron 程序跟着改 |
| 0327-D24 | `apps/desktop/tests/keyboard.spec.ts` | 替身跟着改 |
| 0327-D24 | `packages/client/ui-sidebar-browser/src/types.ts` | 浏览器桥加被拦的证书是什么、问放行、撤回 |
| 0327-D24 | `packages/client/ui-sidebar-browser/tests/apply.client.spec.ts` | 替身跟着改 |
| 0327-D24 | `packages/client/ui-sidebar-browser/tests/electron-frame.client.spec.ts` | 替身跟着改 |
| 0327-D24 | `packages/client/ui-sidebar-browser/tests/electron-harness.client.ts` | 替身跟着改 |
| 0327-D25 | `packages/client/ui-theme/tests/color-tokens.client.spec.ts` | 颜色字面量检查放行一个文件：浏览器卡照 Chrome 画的说明页的颜色 |
| 0327-D26 | `apps/desktop/src/browser-certificates.ts` | 清过期只留一处，放行别的不再顺手清掉，连接才会照关 |
| 0327-D26 | `apps/desktop/src/browser-guests.ts` | 同时来的请求等同一次过期检查 |
| 0327-D26 | `apps/desktop/tests/browser-certificates.spec.ts` | 核对放行别的以后仍说得出有过期的；收尾等写盘结束 |
| 0327-D26 | `apps/desktop/tests/browser-guests.spec.ts` | 新文件：核对关连接时请求都等着 |
| 0327-D27 | `apps/desktop/README.i18n.yaml` | 同步翻译记录 |
| 0327-D27 | `apps/desktop/README.md` | 说明好证书作废以前的接受，改对满一周时开着的页面不动 |
| 0327-D27 | `apps/desktop/README.zh.md` | 说明好证书作废以前的接受，改对满一周时开着的页面不动 |
| 0327-D27 | `apps/desktop/src/browser-guests.ts` | 主机给出好证书就撤掉以前的接受，旧连接在打开下一个页面前关 |
| 0327-D27 | `apps/desktop/tests/browser-certificates.e2e.ts` | 真 Electron 里加验好证书撤接受、别的端口的旧连接 |
| 0327-D27 | `apps/desktop/tests/browser-guests.spec.ts` | 核对好证书撤接受、存不上也照样 |
| 0327-D27 | `apps/desktop/tests/fixtures/browser-certificates-smoke.mjs` | 上面那条用例的 Electron 程序跟着改 |
| 0327-D27 | `apps/desktop/tests/keyboard.spec.ts` | 替身跟着改 |
| 0328-T1 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 控制里加 showEntry：别处要树展开、选中、滚到一个项目，可以不抢键盘 |
| 0328-T1 | `packages/client/ui-sidebar-files/tests/file-browser.client.spec.tsx` | 用例：从别处定位，查找时先退出，键盘不动 |
| 0328-T3 | `packages/client/ui-reference/src/client/chat-targets.ts` | 选择器的候选标明哪一项是新开对话；文件可以不属于任何 Session |
| 0328-T3 | `packages/client/ui-reference/README.md` | 说明 isNew 和没有来源的文件 |
| 0328-T3 | `packages/client/ui-reference/README.zh.md` | 说明 isNew 和没有来源的文件 |
| 0328-T3 | `packages/client/ui-reference/README.i18n.yaml` | 中英配对记录 |
| 0328-T4 | `packages/api/terminal-controller/src/client/index.ts` | 浏览器里的 insertAtPrompt |
| 0328-T4 | `packages/api/terminal-controller/src/index.ts` | 新端点 insertInDirectory：把一行写到开着的终端的提示符后面，不回车 |
| 0328-T4 | `packages/api/terminal-controller/src/terminal.ts` | 停在提示符上才写，正在运行程序就不写；和 prefill 共用判断和写法 |
| 0328-T4 | `packages/api/terminal-controller/src/types.ts` | 写入结果的类型 |
| 0328-T4 | `packages/api/terminal-controller/tests/prefill.spec.ts` | 真 zsh、bash：写到提示符后面，运行程序时不写 |
| 0328-T4 | `packages/api/terminal-controller/tests/start.client.spec.ts` | 替身补上新端点 |
| 0328-T4 | `packages/api/terminal-controller/README.md` | 说明 insertInDirectory |
| 0328-T4 | `packages/api/terminal-controller/README.zh.md` | 说明 insertInDirectory |
| 0328-T4 | `packages/api/terminal-controller/README.i18n.yaml` | 中英配对记录 |
| 0328-T4 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 新端点只给主人 |
| 0328-T4 | `scripts/gen-cordis-catalog.ts` | 登记写入结果的类型归哪篇说明 |
| 0328-T4 | `docs/subsystems/workspace.md` | 重新生成：insertInDirectory、lightDrop、目录树的新方法 |
| 0328-T4 | `docs/subsystems/workspace.zh.md` | 重新生成：insertInDirectory、lightDrop、目录树的新方法 |
| 0328-T5 | `packages/subprocess/subprocess/src/types.ts` | 终端活动多一项 editingCommand：shell 还在读这一行，敲没敲过字都算 |
| 0328-T5 | `packages/subprocess/subprocess/README.md` | 说明 editingCommand |
| 0328-T5 | `packages/subprocess/subprocess/README.zh.md` | 说明 editingCommand |
| 0328-T5 | `packages/subprocess/subprocess/README.i18n.yaml` | 中英配对记录 |
| 0328-T5 | `packages/subprocess/subprocess-local/src/shell-activity.ts` | 可能提交或打断这一行的键之后，等新的提示符才算在读；空提示符的判断不变 |
| 0328-T5 | `packages/subprocess/subprocess-local/src/terminal.ts` | 把输入交给判断；前台是 shell 自己才算 |
| 0328-T5 | `packages/subprocess/subprocess-local/tests/shell-activity.spec.ts` | 敲过字还算在读 |
| 0328-T5 | `packages/ssh/ssh/src/schemas.ts` | 远程回答带上 editingCommand |
| 0328-T5 | `packages/api/terminal-controller/src/terminal.ts` | 往开着的终端写一行改看 editingCommand，prefill 仍等空提示符 |
| 0328-T5 | `packages/api/terminal-controller/tests/prefill.spec.ts` | 真 zsh、bash：敲了半行再写、连写两次、刚回车就写 |
| 0328-T5 | `packages/api/terminal-controller/README.md` | 说明接在已经敲的字后面 |
| 0328-T5 | `packages/api/terminal-controller/README.zh.md` | 说明接在已经敲的字后面 |
| 0328-T5 | `packages/api/terminal-controller/README.i18n.yaml` | 中英配对记录 |
| 0328-M2 | `scripts/gen-cordis-catalog.ts` | 客户端服务 changesSources、uiGoal 写进不投影的服务表，文档归各自的包说明 |
| 0328-M2 | `packages/client/ui-deliverables/README.md` | 说明别的来源怎么登记改动文件 |
| 0328-M2 | `packages/client/ui-deliverables/README.zh.md` | 说明别的来源怎么登记改动文件 |
| 0328-M2 | `packages/client/ui-deliverables/README.i18n.yaml` | 中英配对记录 |
| 0328-T6 | `packages/subprocess/subprocess-local/tests/shell-activity-files.spec.ts` | 哪些键之后要等新的提示符，逐个核对 |

## 定制

| 变更号 | 路径 | 用途 |
|---|---|---|
| 1228-oa-install-D3 | `apps/desktop/oa-bin/oa` | 从终端链接定位软件，使用随包的主程序和命令行入口 |
| 1228-oa-install-D3 | `apps/desktop/tests/oa-launcher.spec.ts` | 验证多层链接、含空格的路径、原样传参和入口缺失时的退出行为 |
| 1228-oa-install-D2 | `apps/desktop/src/oa-command.ts` | 挪开后核对链接，辨认应用编号，回退不完整的配置追加，超时收掉登录终端的进程组 |
| 1228-oa-install-D2 | `apps/desktop/tests/oa-command.spec.ts` | 验证链接调换、写入中止、其他应用占名和登录终端探测 |
| 1228-oa-install-D1 | `apps/desktop/src/oa-command.ts` | 桌面主进程检查、安装、修复和移除本机 oa 链接，按登录终端的查找结果追加用户路径 |
| 1228-oa-install-D1 | `apps/desktop/tests/oa-command.spec.ts` | 在临时用户目录验证链接归属、并发冲突、终端查找、权限与配置追加 |
| 1228-backend-D3 | `tsconfig.base.json` | 加后端类型包的子路径 `@openatelier/backend-contract/types`，远程方法的签名从这里引类型 |
| 1228-backend-D3 | `apps/desktop-host/package.json` | 装上后端服务的三个包：后台、界面、类型 |
| 1228-schedules | `tsconfig.base.json` | 登记定时清单数据包的源码路径 |
| 1228-schedules | `tsconfig.client.json` | 前端编译包含定时清单数据包 |
| 1228-schedules | `scripts/product-package-policy.ts` | 定时清单数据只供桌面界面使用 |
| 1228-schedules | `scripts/verify-package-readme-model-experience.ts` | 定时清单包不生成模型输入 |
| 1228-backend-D2 | `tsconfig.base.json` | 加测试用假后端 `@openatelier/backend-client/testing` 的源码路径 |
| 1228-backend-D1 | `pnpm-workspace.yaml` | 放行同一次 Paseo 发布里的命令行包 `@getpaseo/cli@0.22.4`，`oa` 开发时核对帮助文字用 |
| 1228-backend-D1 | `scripts/product-package-policy.ts` | 登记后端服务的四个新包：类型包，和桌面宿主才装的三个 |
| 1228-backend-D1 | `scripts/verify-product-use.ts` | 类型包这一类认 `packages/oa/backend-contract` 这条路径 |
| 1228-backend-D1 | `scripts/verify-package-readme-model-experience.ts` | 后端服务的四个新包不碰模型输入 |
| 1228-backend-D1 | `tsconfig.base.json` | 加后端服务四个新包的源码路径 |
| 1228-backend-D1 | `tsconfig.client.json` | 加 `@openatelier/backend-contract`、`@openatelier/backend-client` |
| 1228-backend-D1 | `tsconfig.host.json` | 加 `@openatelier/backend-contract`、`@openatelier/backend`、`@openatelier/oa-cli` |
| 1228-worktree-D1 | `apps/desktop/scripts/prepare-dsh.ts` | 从当前目标安装的服务包单独取出工作区插件 |
| 1228-worktree-D1 | `apps/desktop/scripts/runtime-file-policy.ts` | 归档外只准备 worktree-include，重打包前清掉旧副本 |
| 1228-worktree-D1 | `apps/desktop/scripts/electron-builder-config.mjs` | 把工作区插件放在编译器能读到的归档外资源目录 |
| 1228-worktree-D1 | `apps/desktop/electron-builder.config.d.mts` | 声明工作区插件的资源路径 |
| 1228-worktree-D1 | `apps/desktop/tests/macos-signature.spec.ts` | 核对 Mac 包的工作区插件来源和落点 |
| 1228-worktree-D1 | `apps/desktop/tests/runtime-file-policy.spec.ts` | 验证插件源码和许可随包、其他插件排除、缺失时失败 |
| 1224-appearance-D4 | `apps/desktop-host/package.json` | 加外观页的包 @openatelier/settings-appearance |
| 1224-appearance-D4 | `scripts/verify-package-readme-model-experience.ts` | 加外观页的包 @openatelier/settings-appearance |
| 1224-appearance-D4 | `tsconfig.base.json` | 加外观页的包 @openatelier/settings-appearance |
| 1224-appearance-D4 | `tsconfig.client.json` | 加外观页的包 @openatelier/settings-appearance |
| 1224-general-D3 | `apps/desktop-host/package.json` | 桌面宿主依赖两个新包 |
| 1224-general-D3 | `apps/desktop-host/tsconfig.json` | 引新包 `packages/oa/power` |
| 1224-general-D3 | `apps/desktop/package.json` | 桌面版用通用页的桥类型 |
| 1224-general-D3 | `apps/desktop/tsconfig.host.json` | 桌面版用通用页的桥类型 |
| 1224-general-D3 | `scripts/verify-package-readme-model-experience.ts` | 两个新包不碰模型输入 |
| 1224-general-D3 | `tsconfig.base.json` | 加新包 `@openatelier/power`、`@openatelier/settings-general` |
| 1224-general-D3 | `tsconfig.client.json` | 加新包 `@openatelier/power`、`@openatelier/settings-general` |
| 1224-general-D3 | `tsconfig.host.json` | 加新包 `@openatelier/power`、`@openatelier/settings-general` |
| 1224-host-D1 | `apps/desktop-host/package.json` | 桌面宿主依赖主机页的插件 |
| 1224-host-D1 | `scripts/verify-package-readme-model-experience.ts` | 主机页的包不碰模型输入 |
| 1224-host-D1 | `tsconfig.base.json` | 加主机页 `@openatelier/settings-host` 的源码路径 |
| 1224-host-D1 | `tsconfig.client.json` | 引新包 `packages/oa/settings-host` |
| 1224-about-D4 | `apps/desktop-host/package.json` | 桌面宿主依赖关于页的插件 |
| 1224-about-D4 | `scripts/verify-package-readme-model-experience.ts` | 关于页的包不碰模型输入 |
| 1224-about-D4 | `tsconfig.base.json` | 加关于页 `@openatelier/settings-about` 的源码路径 |
| 1224-about-D4 | `tsconfig.client.json` | 引新包 `packages/oa/settings-about` |
| 1224-keys-D4 | `tsconfig.base.json` | 设置页共用件 `@openatelier/settings/client/parts` 指到源码 |
| 1224-keys-D2 | `tsconfig.base.json` | 加快捷键页 `@openatelier/settings-shortcuts` 的源码路径 |
| 1224-keys-D2 | `tsconfig.client.json` | 引新包 `packages/oa/settings-shortcuts` |
| 1224-keys-D2 | `apps/desktop-host/package.json` | 桌面宿主依赖快捷键页的插件 |
| 1224-keys-D2 | `scripts/verify-package-readme-model-experience.ts` | 快捷键页的包不碰模型输入 |
| 1224-settings-D1 | `tsdown.config.ts` | 打包跳过网页宿主和它的部署包：两个都按仓库里的源码用，没有编译出来的入口 |
| 1224-settings-D2 | `tsconfig.base.json` | 设置包的契约 `@openatelier/settings/client/contract` 指到源码 |
| 0337-W1 | `tsconfig.host.json` | 源码网页宿主和配置升级纳入 Host 类型检查 |
| 0332-D1 | `packages/api/session-controller/README.md` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/api/session-controller/README.zh.md` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/api/session-controller/src/client/sessions/session.ts` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/api/session-controller/tests/session-pending-submissions.client.spec.ts` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/client/ui-chat/README.md` | 发送时显示消息，消息入列后到收到运行状态前持续显示工作中 |
| 0332-D1 | `packages/client/ui-chat/README.zh.md` | 发送时显示消息，消息入列后到收到运行状态前持续显示工作中 |
| 0332-D1 | `packages/client/ui-chat/src/client/chat/ChatFlow.tsx` | 发送时显示消息，消息入列后到收到运行状态前持续显示工作中 |
| 0332-D1 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 发送时显示消息，消息入列后到收到运行状态前持续显示工作中 |
| 0332-D1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 发送时显示消息，消息入列后到收到运行状态前持续显示工作中 |
| 0332-D1 | `packages/client/ui-conversation/README.md` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/README.zh.md` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/src/client/input/editor/DraftEditor.tsx` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/src/client/input/machine.ts` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/src/client/service.ts` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/src/client/skeleton/InputBar.module.css` | 收起已显示在对话中的草稿，保留一行输入位置 |
| 0332-D1 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 提前回显期间一并收起草稿、附件和引用，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/tests/conversation-registry.client.spec.ts` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/client/ui-conversation/tests/submit-machine.client.spec.ts` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/test-support/client-runtime/src/sessions.ts` | 测试会话提供提前回显方法 |
| 0328-E00 | `packages/feedback/README.md` | 摘要控制在 100 个词以内 |
| 0328-E00 | `packages/feedback/README.i18n.yaml` | 更新双语校验记录 |
| 0328-E00 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 行内代码里像文件的名字也能点，用例跟上 |
| 0327-A3T | `packages/schedule/schedule/src/runtime.ts` | 权限不可用时按任务不可用报告并停止投递 |
| 0327-A4T | `packages/api/session-controller/src/commands.ts` | 引入持久化会话权限投影声明 |
| 0328-E0 | `packages/api/session-controller/src/commands.ts` | 权限投影声明改从包的主入口引入，构建才认得到 |
| 0327-A6 | `docs/capability-seams.zh.md` | 去掉已删除的反馈命令说明 |
| 0327-A6 | `docs/capability-seams.i18n.yaml` | 更新双语校验记录 |
| 0327-A4 | `packages/api/session-controller/src/commands.ts` | 分叉使用源对话当前权限，未知权限按只读处理 |
| 0327-A4 | `packages/api/session-controller/tests/fork-source.host.spec.ts` | 验证从完全访问的旧消息分叉仍保留当前只读权限 |
| 0327-A3 | `packages/api/session-controller/package.json` | 登记权限服务与测试依赖 |
| 0327-A3 | `packages/schedule/schedule/package.json` | 登记权限服务与测试依赖 |
| 0327-A3 | `packages/schedule/schedule/src/index.ts` | 创建和编辑定时任务时保留发起方的权限上限 |
| 0327-A3 | `packages/schedule/schedule/src/runtime.ts` | 新建和重试投递前按任务与会话两者较严者限制权限 |
| 0327-A3 | `packages/schedule/schedule/src/storage.ts` | 持久化定时任务的权限上限 |
| 0327-A3 | `packages/schedule/schedule/src/types.ts` | 声明创建会话的权限上限 |
| 0327-A3 | `packages/schedule/schedule/tests/harness.ts` | 用真实权限服务验证投递 |
| 0327-A3 | `packages/schedule/schedule/tests/targets.spec.ts` | 验证旧任务、未知权限和重试只会收窄 |
| 0327-A3 | `packages/schedule/schedule/tsconfig.json` | 声明权限服务类型依赖 |
| 0327-A3 | `packages/schedule/tool-schedule/package.json` | 登记权限服务与测试依赖 |
| 0327-A3 | `packages/schedule/tool-schedule/src/index.ts` | 创建和编辑定时任务时保留发起方的权限上限 |
| 0327-A3 | `packages/schedule/tool-schedule/tests/tool-schedule.spec.ts` | 验证只读来源创建和编辑任务到期投递的权限 |
| 0327-A3 | `packages/schedule/tool-schedule/tsconfig.json` | 声明权限服务类型依赖 |
| 0327-A2 | `packages/api/session-controller/src/agent.ts` | 脱离后的子对话恢复时不再重设默认权限 |
| 0327-A2 | `packages/interaction/permission-presets/src/index.ts` | 只解除没有对应预设的委派批准限制，保留沙箱级别 |
| 0327-A2 | `packages/api/session-controller/tests/inherited-permissions.host.spec.ts` | 验证三种沙箱脱离后及用户改档后的落盘恢复 |
| 0307-C1 | `.agents/notes/implemented/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `.agents/notes/implemented/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `.agents/notes/implemented/architecture/2026-07-10-single-file-executable-sdk-runtime-distribution.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `.agents/notes/implemented/process/2026-07-26-ci-failover-runbook.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `.agents/notes/implemented/process/2026-07-26-ci-failover-runbook.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `.agents/notes/implemented/process/2026-07-26-ci-failover-runbook.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `.agents/notes/implemented/process/2026-12-02-pr-ci-job-concurrency.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `.agents/notes/implemented/process/2026-12-02-pr-ci-job-concurrency.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `.agents/notes/implemented/process/2026-12-02-pr-ci-job-concurrency.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `.agents/skills/dsh-pr-description/SKILL.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `apps/desktop-publisher/README.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `apps/desktop-publisher/README.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `apps/desktop-publisher/README.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `apps/desktop/packaging/README.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `apps/desktop/packaging/README.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `apps/desktop/packaging/README.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `docs/development.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `docs/development.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `docs/development.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `docs/i18n/README.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `docs/i18n/README.md` | 删除过期的评审说明翻译例外 |
| 0307-C1 | `docs/i18n/README.zh.md` | 删除过期的评审说明翻译例外 |
| 0307-C1 | `docs/testing.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `docs/testing.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `docs/testing.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `packages/computer-use/cua-macos/native/README.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `packages/computer-use/cua-macos/native/README.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `packages/computer-use/cua-macos/native/README.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `packages/ssh/ssh-helper-runtime/README.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `packages/ssh/ssh-helper-runtime/README.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `packages/ssh/ssh-helper-runtime/README.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `python/development.i18n.yaml` | 同步上游 CI 引用翻译记录 |
| 0307-C1 | `python/development.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `python/development.zh.md` | 以文字标明上游 CI 配置已移除 |
| 0307-C1 | `apps/desktop/tests/desktop-publish-local-preflight.spec.ts` | 保留本地发布预检，移除工作流断言 |
| 0307-C1 | `apps/desktop/tests/desktop-rollout.spec.ts` | 保留灰度发布行为测试，移除工作流断言 |
| 0307-C1 | `package.json` | 移除三个上游自动化测试命令 |
| 0307-C1 | `scripts/ci-workflow.spec.ts` | 保留 Wine、Vitest、bubblewrap 和 Git 钩子的独立检查 |
| 0307-C1 | `scripts/client-build-environment.client.spec.ts` | 移除工作流环境断言 |
| 0307-C1 | `scripts/cua-helper/payload.spec.ts` | 移除签名工作流断言 |
| 0307-C1 | `scripts/doc-budgets.manifest.json` | 移除 GitHub 说明的字数预算 |
| 0307-C1 | `scripts/no-nested-ternary.baseline.json` | 移除已删代码的基线 |
| 0307-C1 | `scripts/run-gates.spec.ts` | 核对门禁调用的脚本、Node 版本和 Wine 执行范围 |
| 0307-C1 | `scripts/run-gates.ts` | 从两组门禁移除上游自动化测试 |
| 0307-C1 | `scripts/translation-pairing.manifest.json` | 移除 GitHub 评审说明的翻译例外 |
| 0307-L1 | `LICENSE` | 保留 DeepSeek 版权和 MIT 正文，增加 WolffyCode 版权 |
| 0307-P0 | `tsconfig.host.json` | 让工作区脚本参加 Host 类型检查 |
| 0307-P0 | `packages/subprocess/subprocess-local/tests/spawn-runner.spec.ts` | 显式指定 Windows 搜索环境，隔离启动器继承的当前目录查询开关 |
| 0307-P0 | `scripts/check-workspace-constraints.spec.ts` | 部署包不属上游发布族，强制 private，保留其他包的发布约束 |
| 0307-P0 | `scripts/verify-repository-references.ts` | 账本与两份历史校验脚本需要提交号作为核验依据，仅豁免这三个文件的提交号检查 |
| 0307-P0 | `scripts/verify-repository-references.spec.ts` | 验证同名文件、相邻路径与组织地址仍受检查 |
| 0307-P0 | `scripts/check-workspace-constraints.ts` | 部署包不属上游发布族，强制 private，保留其他包的发布约束 |
| 0307-P0 | `scripts/gen-config-catalog.spec.ts` | 仅 packages/oa/ 私有包校验唯一声明的根 .mjs 源入口，其余包仍要求 src/index.js |
| 0307-P0 | `scripts/gen-config-catalog.ts` | 仅 packages/oa/ 私有包校验唯一声明的根 .mjs 源入口，其余包仍要求 src/index.js |
| 0307-P0 | `scripts/verify-package-dependencies.ts` | 仅 packages/oa/ 私有包校验唯一声明的根 .mjs 源入口，其余包仍要求 src/index.js |
| 0307-S1 | `apps/desktop/tests/desktop-channel-version.spec.ts` | 桌面渠道身份、构建产物和隔离启动夹具 |
| 0307-S1 | `apps/desktop/tests/dev.spec.ts` | 桌面渠道身份、构建产物和隔离启动夹具 |
| 0307-S1 | `apps/desktop/tests/macos-disk-image-signature.spec.ts` | 桌面渠道身份、构建产物和隔离启动夹具 |
| 0307-S1 | `apps/desktop/tests/purge-command.spec.ts` | 桌面渠道身份、构建产物和隔离启动夹具 |
| 0307-S1 | `apps/desktop/tests/shell-file-selection.spec.ts` | 桌面渠道身份、构建产物和隔离启动夹具 |
| 0307-S1 | `apps/desktop/tests/windows-update-publisher.spec.ts` | 桌面渠道身份、构建产物和隔离启动夹具 |
| 0307-S1 | `apps/desktop/README.i18n.yaml` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/README.md` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/README.zh.md` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/package.json` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/desktop-build-paths.mjs` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/desktop-package-environment.mjs` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/dev.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/development-app.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/development-state.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/electron-builder-config.mjs` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/package-macos.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/package-target.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/verify-retained-desktop.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/src/login-shell-environment.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/src/main.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/src/oa-identity.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/desktop-package-environment.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/development-state.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/expected/application-menu-en-US.json` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/expected/application-menu-zh-CN.json` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/installer-packaging.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/macos-signature.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/main-startup.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/oa-identity.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/package-macos.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/tests/welcome-startup.spec.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `tsdown.config.ts` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-S1 | `apps/desktop/scripts/desktop-build-paths.d.mts` | 允许调用者指定打包渠道环境 |
| 0307-D4 | `apps/desktop/renderer/oa-brand/wordmark.svg` | 产品文案、欢迎页及账号能力开关 |
| 0307-D6 | `apps/cli/tests/resolved-profile-boot.spec.ts` | 验证真实桌面入口、启动快照转交和默认组合 |
| 0307-D6 | `apps/desktop-host/tests/desktop-defaults.spec.ts` | 验证真实桌面入口、启动快照转交和默认组合 |
| 0307-D6 | `packages/README.i18n.yaml` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `packages/README.md` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `packages/README.zh.md` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `scripts/optional-bundles.spec.ts` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `scripts/verify-package-readme-model-experience.ts` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `scripts/verify-product-use.spec.ts` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `scripts/verify-product-use.ts` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `tsconfig.base.json` | 从桌面组合识别私有包并检查包文档和依赖 |
| 0307-D6 | `apps/desktop-host/package.json` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop-host/src/desktop-bundles.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop-host/src/index.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop-host/tests/desktop-bundles.spec.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop/src/core-package-set.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop/tests/prepare-package-set.spec.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `scripts/check-workspace-constraints.ts` | 桌面组合和启动身份检查 |
| 0307-D6 | `tsconfig.client.json` | 桌面组合和启动身份检查 |
| 0307-D6 | `apps/desktop/scripts/package-target.ts` | 在品牌包存在后打入桌面 Host 的私有插件 |
| 0307-VI | `apps/desktop/scripts/smoke-channel.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0307-VI | `apps/desktop/scripts/smoke-network.mjs` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0311-D25 | `apps/desktop/scripts/smoke-network.mjs` | 断网守卫放行本机套接字文件，私有守护进程走它 |
| 0307-VI | `apps/desktop/scripts/smoke-runtime.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0307-VI | `apps/desktop/src/host-process.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0307-VI | `apps/desktop/tests/smoke-network.spec.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0311-D25 | `apps/desktop/tests/smoke-network.spec.ts` | 断网守卫放行本机套接字文件的用例 |
| 0307-VI | `apps/desktop/tests/smoke-runtime.spec.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0308-C1 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 无凭据发送时按错误码显示行内提示，保留错误码 |
| 0308-C1 | `packages/client/ui-chat/src/client/locale.ts` | 八种语言说明如何在设置中配置提供商或选择已有模型 |
| 0308-C1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 验证缺凭据提示、错误码及无弹窗 |
| 0309-C1 | `apps/desktop/scripts/package-target.ts` | 用身份包的产品版本生成构建号、产物名和完成记录，仍检查 DSH 清单一致性 |
| 0309-C1 | `apps/desktop/scripts/desktop-build-version.mjs` | 说明产品版本和运行时版本的来源 |
| 0309-C1 | `apps/desktop/scripts/electron-builder-config.mjs` | ASAR 和 macOS 应用使用产品构建号，运行时校验仍用 DSH 版本 |
| 0311-D26 | `apps/desktop/scripts/electron-builder-config.mjs` | 打包后把私有守护进程要用的 esbuild 放到归档外、它会去找的位置 |
| 0309-C1 | `apps/desktop/electron-builder.config.d.mts` | 声明 ASAR 和 macOS 版本字段 |
| 0309-C1 | `apps/desktop/scripts/local-client-branding.ts` | 从产品身份和构建号生成本地客户端展示版本 |
| 0309-C1 | `apps/desktop/scripts/development-app.ts` | 开发包两处版本使用产品版本，升版后重建开发壳 |
| 0309-C1 | `apps/desktop/scripts/development-state.ts` | 开发启动用产品版本写目录标记、请求头和客户端环境 |
| 0309-C1 | `apps/desktop/scripts/dev.ts` | 桌面包清单版本只用于开发运行时 |
| 0309-C1 | `apps/desktop/src/oa-identity.ts` | 统一选择成品和开发时的应用版本 |
| 0309-C1 | `apps/desktop/src/main.ts` | 关于、崩溃报告和更新日志共用应用版本 |
| 0309-C1 | `apps/desktop/scripts/smoke-runtime.ts` | 核 Host 请求头版本，冒烟插件要求精确的 DSH 运行时版本 |
| 0309-C1 | `apps/desktop/tests/desktop-channel-version.spec.ts` | 验证不同渠道的产品构建号和 macOS 版本 |
| 0309-C1 | `apps/desktop/tests/development-state.spec.ts` | 验证开发目录标记、客户端和请求头的产品号 |
| 0309-C1 | `apps/desktop/tests/main-startup.spec.ts` | 主窗口测试注入应用版本 |
| 0309-C1 | `apps/desktop/tests/oa-identity.spec.ts` | 验证成品和开发启动对应用版本的选择 |
| 0309-C1 | `apps/desktop/tests/pack-local-packages.spec.ts` | 本地构建记录夹具包含产品版本 |
| 0309-C1 | `apps/desktop/tests/packaged-runtime-verification.spec.ts` | 对照验证产品号、测试构建号和内核运行时版本 |
| 0311-D26 | `apps/desktop/tests/packaged-runtime-verification.spec.ts` | 打包钩子的用例避开放 esbuild 这一步 |
| 0311-D26 | `apps/desktop/tests/windows-asar-unpack.spec.ts` | 打包钩子的用例避开放 esbuild 这一步 |
| 0309-C1 | `apps/desktop/tests/smoke-runtime.spec.ts` | 验证冒烟对 Host 产品版本的检查 |
| 0309-C1 | `apps/desktop/tests/welcome-startup.spec.ts` | 欢迎窗口测试注入应用版本 |
| 0311-D3 | `pnpm-workspace.yaml` | 放行同版 Paseo 六包，仅排除 0.3.354 的 Claude SDK 平台依赖，按父包版本限定 DSH 可选 peer，防止模型、测试和文档站跟随 Paseo 改版 |
| 0311-D22 | `pnpm-workspace.yaml` | 私有守护进程用 Paseo 0.22.4，六个包按确切版本放行 |
| 0311-D3 | `tsconfig.base.json` | 登记协议的公共、Host 子路径、四个 Host 包源码入口与目录远程游标请求类型 |
| 0311-D20 | `tsconfig.base.json` | 登记协议的 agent 插件、MCP 和全局说明子路径 |
| 0311-D80 | `packages/api/session-controller/src/client/sessions/sources.ts` | 会话来源的登记，按会话归属把调用分给来源或 Host |
| 0311-D80 | `packages/api/session-controller/src/client/sessions/service.ts` | 提供 ctx.sessionSources，来源的行进会话目录 |
| 0311-D80 | `packages/api/session-controller/src/client/sessions/manager.ts` | 收下来源给的一行 |
| 0311-D80 | `packages/api/session-controller/src/client/sessions/remotes.ts` | 会话对象用到的调用单列成一个类型 |
| 0311-D80 | `packages/api/session-controller/src/client/index.ts` | 导出来源类型，声明 ctx.sessionSources |
| 0311-D80 | `packages/api/session-controller/tests/session-sources.client.spec.ts` | 核对来源会话的列表、打开、调用分派和撤掉 |
| 0311-D80 | `packages/api/session-controller/README.md` | 说明会话来源 |
| 0311-D80 | `packages/api/session-controller/README.zh.md` | 说明会话来源 |
| 0311-D80 | `packages/api/session-controller/README.i18n.yaml` | 同步会话来源说明的翻译记录 |
| 0311-D81 | `packages/client/ui-conversation/src/client/contract/composer-senders.ts` | 定下输入框消息交给别的归属方的契约 |
| 0311-D81 | `packages/client/ui-conversation/src/client/input/senders.ts` | 按会话登记替代的发送方 |
| 0311-D81 | `packages/client/ui-conversation/src/client/input/hub.ts` | 普通消息先交给登记的发送方 |
| 0311-D81 | `packages/client/ui-conversation/src/client/service.ts` | 提供 ctx.conversation.senders |
| 0311-D81 | `packages/client/ui-conversation/src/client/index.ts` | 导出发送方类型 |
| 0311-D81 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 矮卡片可以给出输入区文字的可用高度 |
| 0311-D81 | `packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` | 核对消息转交、拒收留草稿和撤掉后恢复 |
| 0311-D81 | `packages/client/ui-conversation/README.md` | 说明发送方和可用高度 |
| 0311-D81 | `packages/client/ui-conversation/README.zh.md` | 说明发送方和可用高度 |
| 0311-D81 | `packages/client/ui-conversation/README.i18n.yaml` | 同步发送方说明的翻译记录 |
| 0311-D82 | `packages/client/ui-approval/src/client/contract/slots.ts` | 批准请求可带命令、说明和只能拒绝，定下 ctx.approvalRequests |
| 0311-D82 | `packages/client/ui-approval/src/client/index.ts` | 提供 ctx.approvalRequests，与 Agent 的批准共用一套呈现 |
| 0311-D82 | `packages/client/ui-approval/src/client/ApprovalPanel.tsx` | 把请求自带的命令和说明交给卡片 |
| 0311-D82 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 画请求自带的命令，只能拒绝时去掉允许 |
| 0311-D82 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 长命令自己滚动，长路径换行 |
| 0311-D82 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对别的来源的批准、撤回、命令原文和只能拒绝 |
| 0311-D82 | `packages/client/ui-approval/README.md` | 说明 ctx.approvalRequests |
| 0311-D82 | `packages/client/ui-approval/README.zh.md` | 说明 ctx.approvalRequests |
| 0311-D82 | `packages/client/ui-approval/README.i18n.yaml` | 同步批准请求说明的翻译记录 |
| 0311-D83 | `packages/client/ui-user-questions/src/client/index.ts` | 提供 ctx.questionRequests，别的来源也用同一个提问面板 |
| 0311-D83 | `packages/client/ui-user-questions/tests/browser-plugin.client.spec.ts` | 核对别的来源提问的回答、放弃和撤回 |
| 0311-D83 | `packages/client/ui-user-questions/README.md` | 说明 ctx.questionRequests |
| 0311-D83 | `packages/client/ui-user-questions/README.zh.md` | 说明 ctx.questionRequests |
| 0311-D83 | `packages/client/ui-user-questions/README.i18n.yaml` | 同步提问请求说明的翻译记录 |
| 0311-D84 | `packages/api/remote-access/src/client/state.ts` | Host 不持有的资源由归属方回答能做什么 |
| 0311-D84 | `packages/api/remote-access/src/client/mount.ts` | 提供 ctx.remoteAccess.grant |
| 0311-D84 | `packages/api/remote-access/tests/client-access.client.spec.ts` | 核对归属方的回答、更新和撤掉 |
| 0311-D84 | `packages/api/remote-access/README.md` | 说明 ctx.remoteAccess.grant |
| 0311-D84 | `packages/api/remote-access/README.zh.md` | 说明 ctx.remoteAccess.grant |
| 0311-D84 | `packages/api/remote-access/README.i18n.yaml` | 同步访问回答说明的翻译记录 |
| 0311-D84 | `packages/test-support/client-runtime/src/access.ts` | 测试用的访问服务补上 grant |
| 0311-D85 | `packages/client/ui-approval/src/client/index.ts` | 撤回批准卡时用内置错误的理由 |
| 0311-D85 | `packages/api/session-controller/src/client/sessions/sources.ts` | 补上取全部来源行的说明 |
| 0311-D85 | `scripts/gen-cordis-catalog.ts` | 登记四个客户端服务的文档归属 |
| 0311-D86 | `scripts/verify-package-readme-model-experience.ts` | 登记本地 CLI 对话包的模型体验 |
| 0311-D86 | `tsconfig.base.json` | 登记本地 CLI 对话包的源码入口 |
| 0311-D86 | `tsconfig.client.json` | 把本地 CLI 对话包纳入客户端编译 |
| 0311-D86 | `apps/desktop/scripts/prepare-package-set.ts` | 本地 CLI 对话包随桌面打包 |
| 0311-D86 | `apps/desktop-host/package.json` | 桌面宿主依赖本地 CLI 对话包 |
| 0311-D87 | `packages/client/ui-approval/src/client/contract/slots.ts` | 批准请求可以给允许按钮起名 |
| 0311-D87 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对允许按钮用请求给的名字 |
| 0311-D87 | `packages/client/ui-approval/README.md` | 说明允许按钮的名字 |
| 0311-D87 | `packages/client/ui-approval/README.zh.md` | 说明允许按钮的名字 |
| 0311-D87 | `packages/client/ui-approval/README.i18n.yaml` | 说明允许按钮的名字 |
| 0311-D88 | `packages/api/session-controller/src/client/sessions/sources.ts` | 来源会话自己给出斜杠命令清单 |
| 0311-D88 | `packages/api/session-controller/src/client/sessions/service.ts` | 提供 ctx.sessionSources.commandsOf |
| 0311-D88 | `packages/api/session-controller/src/client/index.ts` | 导出来源的命令类型 |
| 0311-D88 | `packages/api/session-controller/tests/session-sources.client.spec.ts` | 来源会话的命令替身补上清单和执行结果 |
| 0311-D88 | `packages/api/session-controller/README.md` | 说明来源会话的斜杠命令 |
| 0311-D88 | `packages/api/session-controller/README.zh.md` | 说明来源会话的斜杠命令 |
| 0311-D88 | `packages/api/session-controller/README.i18n.yaml` | 说明来源会话的斜杠命令 |
| 0311-D88 | `packages/client/ui-commands/src/client/service.ts` | 命令清单和执行走会话所属的来源 |
| 0311-D88 | `packages/client/ui-commands/src/client/index.ts` | 依赖会话来源服务 |
| 0311-D88 | `packages/client/ui-commands/tests/service.client.spec.ts` | 核对来源会话问自己的来源，不认识的命令当消息 |
| 0311-D88 | `packages/client/ui-commands/tests/browser-plugin.client.spec.ts` | 补上会话来源服务的替身 |
| 0311-D89 | `packages/client/ui-approval/src/client/contract/slots.ts` | 批准请求可以单独给出目录 |
| 0311-D89 | `packages/client/ui-approval/src/client/index.ts` | 导出批准卡的目录类型 |
| 0311-D89 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 目录单独一行，省略中间，指着看全 |
| 0311-D89 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 命令让出高度自己滚，矮卡里决定所需的内容不滚动就能看到 |
| 0311-D89 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对目录行的全文和最后一段 |
| 0311-D89 | `packages/client/ui-approval/README.md` | 说明批准卡的目录行 |
| 0311-D89 | `packages/client/ui-approval/README.zh.md` | 说明批准卡的目录行 |
| 0311-D89 | `packages/client/ui-approval/README.i18n.yaml` | 说明批准卡的目录行 |
| 0311-D90 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 标出只介绍命令的标题 |
| 0311-D90 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 矮卡按标记收起标题，过样式选择器规则 |
| 0311-D92 | `packages/client/ui-primitives/src/client/DiffBlock.tsx` | 加 compact：只画改动的行，单个文件不重复路径 |
| 0311-D92 | `packages/client/ui-primitives/src/client/DiffBlock.module.css` | compact 的边距 |
| 0311-D92 | `packages/client/ui-primitives/tests/diff-block.client.spec.tsx` | 核对 compact 画什么 |
| 0311-D92 | `packages/client/ui-primitives/README.md` | 说明 compact |
| 0311-D92 | `packages/client/ui-primitives/README.zh.md` | 说明 compact |
| 0311-D92 | `packages/client/ui-primitives/README.i18n.yaml` | 同步 compact 说明的翻译记录 |
| 0311-D93 | `packages/client/ui-approval/src/client/contract/slots.ts` | 目录改叫 location（文件或目录），批准请求可带文件改动 changes |
| 0311-D93 | `packages/client/ui-approval/src/client/index.ts` | 导出改名后的类型 |
| 0311-D93 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 画要写的内容，自己滚动 |
| 0311-D93 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 改动内容让位滚动，矮卡里也看得到 |
| 0311-D93 | `packages/client/ui-approval/src/client/locales.ts` | 展开和收起改动的八种语言文案 |
| 0311-D93 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对改动内容和文件名都在卡里 |
| 0311-D93 | `packages/client/ui-approval/README.md` | 说明 location 和 changes |
| 0311-D93 | `packages/client/ui-approval/README.zh.md` | 说明 location 和 changes |
| 0311-D93 | `packages/client/ui-approval/README.i18n.yaml` | 同步 location 和 changes 说明的翻译记录 |
| 0311-D94 | `packages/api/session-controller/src/types.ts` | 会话来源拒绝调用的错误码 session/source-refused |
| 0311-D94 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 来源写给用户的话原样显示，不带错误码 |
| 0311-D94 | `packages/api/session-controller/README.md` | 说明 session/source-refused |
| 0311-D94 | `packages/api/session-controller/README.zh.md` | 说明 session/source-refused |
| 0311-D94 | `packages/api/session-controller/README.i18n.yaml` | 同步 session/source-refused 说明的翻译记录 |
| 0311-D96 | `packages/interaction/commands/src/types.ts` | 命令可带别名，输入可标为可省 |
| 0311-D96 | `packages/interaction/commands/src/builtin.ts` | 输入的命令先认准确名称，再认别名 |
| 0311-D96 | `packages/interaction/commands/tests/builtin.spec.ts` | 核对别名排在准确名称之后 |
| 0311-D96 | `packages/interaction/commands/README.md` | 说明别名和可省的输入 |
| 0311-D96 | `packages/interaction/commands/README.zh.md` | 说明别名和可省的输入 |
| 0311-D96 | `packages/interaction/commands/README.i18n.yaml` | 同步别名和可省的输入说明的翻译记录 |
| 0311-D97 | `packages/api/session-controller/src/client/sessions/sources.ts` | 来源可为还不归它的会话回答命令，命令变化时发事件 |
| 0311-D97 | `packages/api/session-controller/tests/session-sources.client.spec.ts` | 核对来源为空白会话回答命令 |
| 0311-D97 | `packages/api/session-controller/README.md` | 说明来源为空白会话回答命令 |
| 0311-D97 | `packages/api/session-controller/README.zh.md` | 说明来源为空白会话回答命令 |
| 0311-D97 | `packages/api/session-controller/README.i18n.yaml` | 同步来源为空白会话回答命令说明的翻译记录 |
| 0311-D97 | `scripts/gen-cordis-catalog.ts` | 登记命令变化的事件归会话接口的说明 |
| 0311-D98 | `packages/client/ui-commands/src/client/service.ts` | 别家会话只列来源的命令，认别名，来源的拒绝原样显示，可省输入的命令名称打全就执行 |
| 0311-D98 | `packages/client/ui-commands/tests/service.client.spec.ts` | 核对别名、重取、拒绝的写法和可省的输入 |
| 0311-D98 | `packages/client/ui-commands/README.md` | 说明来源的命令和可省的输入 |
| 0311-D98 | `packages/client/ui-commands/README.zh.md` | 说明来源的命令和可省的输入 |
| 0311-D98 | `packages/client/ui-commands/README.i18n.yaml` | 同步来源的命令和可省的输入说明的翻译记录 |
| 0311-D99 | `packages/client/ui-input-trigger/src/types.ts` | 来源可标明只给 Host 自己的 Agent |
| 0311-D99 | `packages/client/ui-input-trigger/src/client/service.ts` | 别的 agent 运行的会话去掉这类来源 |
| 0311-D99 | `packages/client/ui-input-trigger/README.md` | 说明ownAgentOnly |
| 0311-D99 | `packages/client/ui-input-trigger/README.zh.md` | 说明ownAgentOnly |
| 0311-D99 | `packages/client/ui-input-trigger/README.i18n.yaml` | 同步ownAgentOnly说明的翻译记录 |
| 0311-D99 | `packages/client/ui-skill/src/client/index.ts` | Host 的技能只给 Host 自己的 Agent |
| 0311-D99 | `packages/client/ui-plugin-manager/src/client/plugin-reference.ts` | 插件提及只给 Host 自己的 Agent |
| 0311-D100 | `packages/client/ui-session-status/src/client/status.ts` | 接收别处保管的会话的未读完成 |
| 0311-D100 | `packages/client/ui-session-status/src/client/index.ts` | 导出未读来源的类型 |
| 0311-D100 | `packages/client/ui-session-status/tests/status-view.client.spec.ts` | 核对别处的未读和看到时的告知 |
| 0311-D100 | `packages/client/ui-session-status/README.md` | 说明addReading |
| 0311-D100 | `packages/client/ui-session-status/README.zh.md` | 说明addReading |
| 0311-D100 | `packages/client/ui-session-status/README.i18n.yaml` | 同步addReading说明的翻译记录 |
| 0311-D101 | `packages/client/ui-approval/src/client/contract/slots.ts` | 批准请求可带文档、允许方式和拒绝说明，答复带回选择 |
| 0311-D101 | `packages/client/ui-approval/src/client/index.ts` | 把选择和说明交还给请求方 |
| 0311-D101 | `packages/client/ui-approval/src/client/ApprovalPanel.tsx` | 传递选中的方式和说明 |
| 0311-D101 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 画文档、允许方式的下拉和拒绝说明 |
| 0311-D101 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 文档、下拉和说明框的样式 |
| 0311-D101 | `packages/client/ui-approval/src/client/locales.ts` | 允许方式的八种语言文案 |
| 0311-D101 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对选中的方式、放行内容、文档和拒绝说明 |
| 0311-D101 | `packages/client/ui-approval/README.md` | 说明允许方式、文档和拒绝说明 |
| 0311-D101 | `packages/client/ui-approval/README.zh.md` | 说明允许方式、文档和拒绝说明 |
| 0311-D101 | `packages/client/ui-approval/README.i18n.yaml` | 同步允许方式、文档和拒绝说明说明的翻译记录 |
| 0311-D103 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 拒绝说明先收成一行，放不下的文档可在弹窗里看全文 |
| 0311-D103 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 文档占满宿主给的高度，最小的卡里也留放大按钮 |
| 0311-D103 | `packages/client/ui-approval/src/client/locales.ts` | 放大和关闭的八种语言文案 |
| 0311-D103 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对点开说明再写 |
| 0311-D103 | `packages/client/ui-approval/README.md` | 说明放大文档和收起的说明框 |
| 0311-D103 | `packages/client/ui-approval/README.zh.md` | 说明放大文档和收起的说明框 |
| 0311-D103 | `packages/client/ui-approval/README.i18n.yaml` | 同步放大文档说明的翻译记录 |
| 0311-D104 | `docs/subsystems/commands.md` | 写上命令的别名和可省的输入 |
| 0311-D104 | `docs/subsystems/commands.zh.md` | 写上命令的别名和可省的输入 |
| 0311-D104 | `packages/client/ui-commands/src/client/service.ts` | 注明报错只给人看，不带错误码 |
| 0311-D104 | `packages/client/ui-approval/src/client/contract/slots.ts` | 补 answerOf 的参数和返回说明 |
| 0311-D104 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 两位数的列表序号不被切掉 |
| 0311-D105 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 有没有文档改由卡片标明，不用 :has |
| 0311-D105 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 标明卡里有文档、能不能放大 |
| 0311-D106 | `packages/client/ui-approval/src/client/contract/slots.ts` | 允许方式可带再确认一次的问话，第一项是最谨慎的 |
| 0311-D106 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 按钮和 Enter 都先过再确认，焦点落在取消上 |
| 0311-D106 | `packages/client/ui-approval/src/client/locales.ts` | 取消的八种语言文案 |
| 0311-D106 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对默认取第一项、要再确认的不会一次放行 |
| 0311-D106 | `packages/client/ui-approval/README.md` | 说明默认取第一项和再确认 |
| 0311-D106 | `packages/client/ui-approval/README.zh.md` | 说明默认取第一项和再确认 |
| 0311-D106 | `packages/client/ui-approval/README.i18n.yaml` | 同步默认取第一项和再确认说明的翻译记录 |
| 0311-D107 | `packages/api/session-controller/src/client/sessions/sources.ts` | 能问一个会话是不是别处保管的 |
| 0311-D107 | `packages/api/session-controller/src/client/sessions/service.ts` | 转给来源登记处回答 |
| 0311-D107 | `packages/client/ui-conversation/src/client/service.ts` | 别处保管的会话不上传：图片随消息带，附件可从别的输入框接过来 |
| 0311-D107 | `packages/client/ui-conversation/src/client/apply.ts` | 上传与否问同一处，收不了的文件当场说明 |
| 0311-D107 | `packages/client/ui-conversation/src/client/input/hub.ts` | 替代发送方拿到附件本身 |
| 0311-D107 | `packages/client/ui-conversation/src/client/contract/composer-senders.ts` | 替代发送方拿到附件本身 |
| 0311-D107 | `packages/client/ui-conversation/src/client/locales.ts` | 按位置收文件的说明，八种语言 |
| 0311-D107 | `packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` | 核对接过附件和随消息带图片 |
| 0311-D107 | `packages/client/ui-attachment/src/MessageImage.tsx` | 没报尺寸的图片按加载出来的大小显示 |
| 0311-D108 | `packages/api/session-controller/src/client/sessions/manager.ts` | 别处保管的子 agent 按它自己的会话读，撤下时不留 |
| 0311-D108 | `packages/api/session-controller/src/client/sessions/service.ts` | 告诉目录哪些会话是别处保管的 |
| 0311-D108 | `packages/api/session-controller/tests/manager.client.spec.ts` | 核对别处保管的子 agent 怎么读、怎么撤 |
| 0311-D109 | `packages/api/session-controller/tests/manager.client.spec.ts` | 假远端按文件里别处的写法标类型 |
| 0311-D109 | `packages/client/ui-commands/tests/service.client.spec.ts` | 假的会话来源标明参数类型 |
| 0311-D110 | `packages/api/session-controller/tests/manager.client.spec.ts` | 新用例改用文件里已有的建管理器函数 |
| 0311-D111 | `packages/client/ui-conversation/src/client/service.ts` | 把文件登记成草稿附件的方法列进接口，回退时图片能放回输入框 |
| 0311-D112 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 会把密钥交出去的话单独醒目写 |
| 0311-D112 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 醒目色；下面还有内容时底边渐隐 |
| 0311-D112 | `packages/client/ui-approval/src/client/contract/slots.ts` | 批准请求多一项醒目的话 |
| 0311-D112 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对醒目的话单独一行 |
| 0322-D1 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 卡片打开时先选中请求方标出的那一种允许方式 |
| 0322-D1 | `packages/client/ui-approval/src/client/contract/slots.ts` | 允许方式可标为打开时选中，顺序仍是最谨慎的在前 |
| 0322-D1 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对标出的那一种先选中、顺序不变 |
| 0322-D1 | `packages/client/ui-approval/README.md` | 说明 isPreselected |
| 0322-D1 | `packages/client/ui-approval/README.zh.md` | 说明 isPreselected |
| 0322-D1 | `packages/client/ui-approval/README.i18n.yaml` | 同步 isPreselected 说明的翻译记录 |
| 0311-D113 | `packages/client/ui-primitives/src/client/markdown/MarkdownDelegate.tsx` | 调用方可以要求别处服务器的图片点了才加载 |
| 0311-D113 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 没点之前画一个写明域名的按钮 |
| 0311-D113 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.module.css` | 这个按钮的样子 |
| 0311-D113 | `packages/client/ui-primitives/tests/markdown.client.spec.tsx` | 核对点之前不加载 |
| 0311-D113 | `packages/client/ui-chat/src/client/contract/slots.ts` | 对话视图多一项：这个会话的远程图片要不要先问 |
| 0311-D113 | `packages/client/ui-chat/src/client/apply.ts` | 别处保管的会话都先问，自己的照旧 |
| 0311-D113 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 把要求交给正文 |
| 0311-D113 | `packages/client/ui-chat/src/client/locale.ts` | 按钮上的话，八种语言 |
| 0311-D114 | `packages/client/ui-sidebar-documentpreview/src/client/source/excerpt.ts` | 新文件：只画看得见的行的代码视图，把选中的行告诉外面 |
| 0311-D114 | `packages/client/ui-sidebar-documentpreview/src/client/source/editor.ts` | 选区一变就告诉外面 |
| 0311-D114 | `packages/client/ui-sidebar-documentpreview/src/client/index.ts` | 导出选区的类型 |
| 0311-D115 | `packages/client/ui-primitives/src/client/markdown/RemoteImages.tsx` | 别处服务器的图片能不能自动加载，由放它的那一块界面定；没人定就等用户点 |
| 0311-D115 | `packages/client/ui-primitives/src/client/markdown/MarkdownDelegate.tsx` | 撤掉按调用方要求先问的那一项 |
| 0311-D115 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 默认先画写明域名的按钮，允许的地方才自动加载 |
| 0311-D115 | `packages/client/ui-primitives/src/client/index.ts` | 导出上面这条规则 |
| 0311-D115 | `packages/client/ui-primitives/tests/markdown.client.spec.tsx` | 核对没人允许时不加载 |
| 0311-D115 | `packages/client/ui-primitives/tests/markdown-test-components.tsx` | 渲染用例在允许加载的地方跑 |
| 0311-D115 | `packages/client/ui-primitives/tests/markdown-render-units.client.spec.tsx` | 同上 |
| 0311-D115 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 对话内容多一项：这个会话的文字能不能自动加载别处的图片 |
| 0311-D115 | `packages/client/ui-conversation/src/client/apply.ts` | 只有本机自己的会话能 |
| 0311-D115 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 规则包住正文和接管输入框的批准卡、提问卡 |
| 0311-D115 | `packages/client/ui-conversation/src/client/locales.ts` | 按钮上的话，从 ui-chat 挪来 |
| 0311-D115 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 夹具补上这一项 |
| 0311-D115 | `packages/client/ui-chat/src/client/apply.ts` | 撤掉只管正文的那一项 |
| 0311-D115 | `packages/client/ui-chat/src/client/contract/slots.ts` | 撤掉只管正文的那一项 |
| 0311-D115 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 撤掉只管正文的那一项 |
| 0311-D115 | `packages/client/ui-chat/src/client/locale.ts` | 按钮上的话挪到 ui-conversation |
| 0311-D115 | `packages/client/ui-sidebar-documentpreview/tests/markdown-body.client.spec.tsx` | 预览里别处的图片点了才加载 |
| 0311-D115 | `packages/experimental/client-ui-forge/tests/review-detail.client.spec.tsx` | 说明里别处的图片点了才加载 |
| 0311-D116 | `packages/client/ui-primitives/src/client/settings-page/SettingsPage.tsx` | 设置页的标题和带框一节做成共用件 |
| 0311-D116 | `packages/client/ui-primitives/src/client/settings-page/SettingsPage.module.css` | 样子从通用设置那页挪来 |
| 0311-D116 | `packages/client/ui-primitives/src/client/index.ts` | 导出共用件 |
| 0311-D116 | `packages/client/ui-settings-general/src/client/GeneralSection.tsx` | 通用设置改用共用件 |
| 0311-D116 | `packages/client/ui-settings-general/src/client/GeneralSection.module.css` | 只留它自己的分隔线规则 |
| 0311-D3 | `tsconfig.host.json` | 将目录、两家提供方、私有运行时及 0311 共用测试替身纳入 Host 编译 |
| 0311-D3 | `scripts/verify-package-readme-model-experience.ts` | 登记五包的模型体验说明归属 |
| 0311-D3 | `tsconfig.client.json` | 客户端挂载目录描述符时引用公共协议工程 |
| 0311-D3 | `scripts/gen-cordis-catalog.ts` | 为目录的七个私有服务登记文档归属，公开服务目录保持原边界 |
| 0311-D3 | `scripts/gen-cordis-catalog-partition.spec.ts` | 逐项检查七个私有服务的说明和漏登报错 |
| 0311-D3 | `apps/desktop/scripts/runtime-overrides.ts` | 从源码工作区取出按父包精确版本删除的可选包（Paseo 带来的 Claude SDK 0.3.354 八个原生平台包），并核运行时锁里没有它们 |
| 0311-D3 | `apps/desktop/tests/runtime-overrides.spec.ts` | 验证只取精确父版本的删除项、不带版本改写，锁里还解析被删的包时拒绝 |
| 0311-D3 | `apps/desktop/src/project-manager.ts` | 运行时工作区配置带上构建传入的可选包删除项，Paseo 带来的 esbuild、msgpackr-extract 安装脚本不放行 |
| 0311-D3 | `apps/desktop/scripts/prepare-dsh.ts` | 构建运行时时传入源码工作区的删除项，生成锁后核对 |
| 0311-D2 | `apps/desktop/scripts/runtime-file-policy.ts` | 桌面运行时不带 Paseo 随包插件（其中有的会读本机凭据、连厂商服务），私有守护进程不靠它们也能启动；不拷应用归档不收的 .gitkeep 占位文件 |
| 0311-D2 | `apps/desktop/tests/runtime-file-policy.spec.ts` | 验证只去掉 Paseo server 的随包插件目录，server 其余文件和别的包同名目录都保留；.gitkeep 不拷 |
| 0311-D2 | `apps/desktop-host/package.json` | 桌面宿主依赖 0311 的四个 Host 插件及运行时要用的 agent-contracts、identity，随包但默认不启用 |
| 0311-D2 | `apps/desktop/scripts/prepare-package-set.ts` | 私有包清单加上 0311 的六个包，逐个核在生产闭包里 |
| 0311-D2 | `apps/desktop/tests/prepare-package-set.spec.ts` | 夹具直接用私有包清单，不再抄一份 |
| 0311-D2 | `scripts/gen-third-party-notices.ts` | 把单个运行时包的许可判定（宽松许可、项目方授权、LibreOffice Kit 的 MPL-2.0）导出成 isAcceptedRuntimeLicense，供成品闭包逐包复用，原断言改用它 |
| 0311-D2 | `scripts/gen-third-party-notices.spec.ts` | 验证单包判定与断言用同一套政策 |
| 0311-D2 | `THIRD_PARTY_NOTICES.md` | 重生成：paseo-runtime 运行时依赖的 @getpaseo/client、protocol、server 三个 Apache-2.0 包补进第三方声明 |
| 0310-D7 | `tsconfig.base.json` | agent-contracts 和画布七个包按导出子路径加编译路径 |
| 0310-D7 | `tsconfig.host.json` | agent-contracts、hosts / canvas 的 Host 项目、会话 id 转换子项目进根 Host 项目；隔离样例不进 Host 汇总 |
| 0311-D23 | `tsconfig.host.json` | Claude 模块进 Host 编译 |
| 0311-D140 | `tsconfig.host.json` | Codex 模块进 Host 编译 |
| 0310-D7 | `tsconfig.client.json` | 画布七个包的 Client 项目进根 Client 项目 |
| 0310-D7 | `scripts/verify-package-readme-model-experience.ts` | 登记 agent-contracts 和画布七个包说明的模型体验 |
| 0310-D7 | `scripts/gen-cordis-catalog.ts` | 画布、对话组件和主机是浏览器服务，逐键登记客户端 README 归属 |
| 0310-D7 | `scripts/gen-cordis-catalog-partition.spec.ts` | 逐键核对文档路径及服务名，撤销登记应报分区错误 |
| 0310-D7 | `scripts/gen-cordis-catalog.ts` | 记录本机身份服务的页面和设置面板的浏览器文档归属 |
| 0310-D7 | `scripts/gen-cordis-catalog-partition.spec.ts` | 验证撤掉本机身份映射或设置面板归属会报错 |
| 0310-D7 | `scripts/gen-doc-graphs.ts` | 登记本机身份服务的提供方和消费方 |
| 0310-D7 | `docs/capability-seams.md` | 生成本机身份服务关系图 |
| 0310-D7 | `docs/capability-seams.zh.md` | 在中文关系图中说明本机身份服务的提供方和消费方 |
| 0310-D7 | `docs/capability-seams.i18n.yaml` | 同步本机身份服务关系图的双语记录 |
| 0310-D7 | `scripts/gen-cordis-catalog.ts` | 画布存储服务归存储页，它的记录类型和提交版本由画布说明承担文档 |
| 0313-D16 | `scripts/gen-cordis-catalog.ts` | 主机连接状态 `ctx.hostStatus` 是浏览器服务，登记由主机包 README 承担文档 |
| 0313-D18 | `scripts/gen-cordis-catalog.ts` | 画布列表 `ctx.canvases` 是浏览器服务，登记由画布包 README 承担文档 |
| 0313-D41 | `scripts/gen-cordis-catalog.ts` | 底部正中的提示条 `ctx.toasts`、确认框 `ctx.confirm` 是浏览器服务，登记由外壳包 README 承担文档 |
| 0313-D85 | `scripts/gen-cordis-catalog.ts` | 栏按钮的描述 `ctx.barButtons`（栏放不下时「⋯」菜单用它的图标、键、按了干什么）是浏览器服务，登记由外壳包 README 承担文档 |
| 0313-D93 | `scripts/gen-cordis-catalog.ts` | 栏占掉的各边像素 `ctx.barInsets`（画布镜头框住东西时让开栏）是浏览器服务，登记由外壳包 README 承担文档 |
| 0313-D43 | `tsconfig.base.json` | 品牌包的图标表按导出子路径 `@openatelier/ui-brand/client/icons` 加编译路径 |
| 0313-D46 | `tsconfig.base.json` | 品牌包的色板按导出子路径 `@openatelier/ui-brand/client/palette` 加编译路径 |
| 0315-D705 | `tsconfig.base.json` | 品牌包的 v1 令牌对照按导出子路径 `@openatelier/ui-brand/client/v1-tokens` 加编译路径 |
| 0313-D47 | `tsconfig.base.json` | 搜索插件 `@openatelier/search` 和它的 `/client`、`/client/contract` 子路径，画布的 `/client/command-keys` 子路径加编译路径 |
| 0313-D47 | `tsconfig.client.json` | 搜索插件的 Client 项目进根 Client 项目 |
| 0313-D47 | `scripts/gen-cordis-catalog.ts` | 搜索面板服务 `ctx.search` 是浏览器服务，登记由搜索包 README 承担文档 |
| 0313-D38 | `scripts/gen-cordis-catalog.ts` | 画布存储写入带的 `WriteTicket`（窗口写入的编号，Host 按号落盘）由画布包 README 承担文档 |
| 0313-D38 | `scripts/gen-cordis-catalog-partition.spec.ts` | 核对 `WriteTicket` 的归属写在画布包 README 里 |
| 0313-D47 | `scripts/verify-package-readme-model-experience.ts` | 登记搜索包说明的模型体验 |
| 0313-D47 | `apps/desktop-host/package.json` | 桌面宿主依赖搜索插件 |
| 0313-D47 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面私有插件清单加搜索插件 |
| 0313-D47 | `apps/desktop/tests/prepare-package-set.spec.ts` | 夹具的私有插件清单加搜索插件 |
| 0313-D200 | `apps/desktop-host/package.json` | 桌面宿主依赖通知插件 `@openatelier/notices`（E6） |
| 0313-D200 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面私有插件清单加通知插件（E6） |
| 0313-D200 | `apps/desktop/tests/prepare-package-set.spec.ts` | 夹具的私有插件清单加通知插件（E6） |
| 0313-D202 | `tsconfig.base.json` | 加通知插件根入口 `@openatelier/notices` 的源码路径：开发时宿主（CLI、整窗用例）按它找到插件（E6） |
| 0313-D208 | `tsconfig.base.json` | 加通知插件 `@openatelier/notices/client` 子路径的源码路径（官方包清单的产品用途检查要它能解析到源码，E6） |
| 0313-D47 | `THIRD_PARTY_NOTICES.md` | 由 `gen-third-party-notices` 生成：搜索插件为拼音首字母加了 pinyin-pro（MIT） |
| 0311-D29 | `THIRD_PARTY_NOTICES.md` | 开发依赖清单加 `@getpaseo/plugin` |
| 0326-D1 | `patches/tsdown@0.22.2.patch` | tsdown 0.22.2 的命令行入口打开了 Node 编译缓存，又每次用带随机参数的新地址加载配置，缓存只增不复用，一次 host 打包多约 2600 个文件；用 pnpm patch 去掉打开缓存的调用 |
| 0326-D1 | `pnpm-workspace.yaml` | 登记 tsdown 0.22.2 的补丁 |
| 1228-attachments-D1 | `THIRD_PARTY_NOTICES.md` | 重新生成，登记 turndown-plugin-gfm，补上以前漏掉的 @shikijs/themes、@codemirror/autocomplete、@codemirror/lang-json、@codemirror/legacy-modes、@dagrejs/dagre 和 @getpaseo/cli |
| 0326-D1 | `THIRD_PARTY_NOTICES.md` | 重生成：排正 pinyin-pro 一行的顺序 |
| 0313-D48 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 分叉会话在网页上的键从 ⇧⌘F 改成 ⌥⇧⌘F，⇧⌘F 让给搜索面板（S12 六） |
| 0313-D48 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | 分叉会话网页键的断言改成 ⌥⇧⌘F |
| 0313-D48 | `packages/client/ui-workspace/README.md` | 说明分叉会话网页上用 ⌥⇧⌘F |
| 0313-D48 | `packages/client/ui-workspace/README.zh.md` | 说明分叉会话网页上用 ⌥⇧⌘F |
| 0313-D48 | `packages/client/ui-workspace/README.i18n.yaml` | 同步分叉会话网页键说明的翻译记录 |
| 0313-D51 | `packages/client/shortcuts/src/client/types.ts` | 服务加 `run(id, context)` 和结果类型 `ShortcutRunResult`：按 id 像原生菜单那样执行命令，搜索面板的命令页签用 |
| 0313-D51 | `packages/client/shortcuts/src/client/index.ts` | 服务的 `run` 转给登记表；导出 `ShortcutRunResult` |
| 0313-D51 | `packages/client/shortcuts/src/client/registry.ts` | 原生菜单用的 `invoke` 改名 `run` 并返回执行结果（ran / 拒绝原因 / 没人接），菜单和命令列表走同一个方法 |
| 0313-D51 | `packages/client/shortcuts/src/client/native.ts` | 原生菜单改调 `registry.run` |
| 0313-D51 | `packages/client/shortcuts/tests/registry.client.spec.ts` | 菜单执行用例改断言 `run` 的结果；新增按 id 执行、未知 id、弹层外放行 |
| 0313-D51 | `packages/client/shortcuts/README.md` | 说明 `run(id, context)` |
| 0313-D51 | `packages/client/shortcuts/README.zh.md` | 说明 `run(id, context)` |
| 0313-D51 | `packages/client/shortcuts/README.i18n.yaml` | 同步 `run` 说明的翻译记录 |
| 0313-D51 | `packages/client/ui-sidebar-right/tests/focus.client.spec.ts` | 菜单执行改调 `registry.run` |
| 0313-D52 | `tsconfig.base.json` | 画布的可观察值小工具 `derived`、`ValueSource` 按导出子路径 `@openatelier/canvas/client/observable` 加编译路径，搜索面板的页签复用它 |
| 0313-D40 | `docs/subsystems/storage.md` | 生成画布存储 `ensureCanvas` 的新说明：找默认画布，没有就建一张放最前 |
| 0313-D40 | `docs/subsystems/storage.zh.md` | 同步画布存储 `ensureCanvas` 新说明的中文页目录 |
| 0313-D39 | `docs/subsystems/storage.md` | 重新生成画布存储 `write` 的说明：带上 `WriteTicket`，按号落盘 |
| 0313-D39 | `docs/subsystems/storage.zh.md` | 同步画布存储 `write` 新说明的中文页目录 |
| 0313-D108 | `docs/subsystems/storage.md` | 重新生成画布存储 `write` 的说明：被跳过以后才到的写入被拒 |
| 0313-D108 | `docs/subsystems/storage.zh.md` | 同步画布存储 `write` 新说明的中文页目录 |
| 0313-D113 | `docs/subsystems/storage.md` | 重新生成画布存储 `write` 的说明：写入票不对的在排队前就拒 |
| 0313-D113 | `docs/subsystems/storage.zh.md` | 同步画布存储 `write` 新说明的中文页目录 |
| 0310-D7 | `scripts/gen-cordis-catalog-partition.spec.ts` | 验证撤掉画布存储服务的页面映射、记录类型或提交版本的归属会报错 |
| 0310-D7 | `scripts/gen-doc-graphs.ts` | 登记画布存储服务的提供方和消费方 |
| 0310-D7 | `docs/capability-seams.md` | 生成画布存储服务关系图 |
| 0310-D7 | `docs/capability-seams.zh.md` | 在中文关系图中说明画布存储服务的提供方和消费方 |
| 0310-D7 | `docs/capability-seams.i18n.yaml` | 同步画布存储服务关系图的双语记录 |
| 0310-D7 | `docs/subsystems/web-server.md` | 生成本机身份服务的说明 |
| 0310-D7 | `docs/subsystems/web-server.zh.md` | 生成本机身份服务的中文页目录 |
| 0310-D7 | `docs/subsystems/storage.md` | 生成画布存储服务的说明，写入按 Host 当时的记录结算、回执带提交版本 |
| 0310-D7 | `docs/subsystems/storage.zh.md` | 生成画布存储服务的中文页目录，写入按 Host 当时的记录结算、回执带提交版本 |
| 0310-D6 | `.jscpd.json` | 忽略已拷入外框的主题投放原文件 |
| 0310-D7 | `apps/desktop-host/package.json` | 桌面宿主依赖七个画布插件 |
| 0311-D23 | `apps/desktop-host/package.json` | 桌面宿主依赖 Claude 模块 |
| 0311-D140 | `apps/desktop-host/package.json` | 桌面宿主依赖 Codex 模块 |
| 0310-D7 | `apps/desktop/scripts/package-target.ts` | 按同一清单逐个准备品牌和七个画布插件 |
| 0310-D7 | `apps/desktop/scripts/prepare-package-set.ts` | 核对桌面生产依赖闭包包含全部私有插件 |
| 0311-D23 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面私有插件清单加 Claude 模块 |
| 0311-D140 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面私有插件清单加 Codex 模块 |
| 0311-D26 | `apps/desktop/scripts/daemon-compiler.mjs` | 新增：给私有守护进程放 esbuild，它在归档里起不来 |
| 0311-D26 | `apps/desktop/scripts/daemon-compiler.d.mts` | 新增：上面这个脚本的类型 |
| 0311-D26 | `apps/desktop/scripts/smoke-daemon.ts` | 新增：用打好的包起停一次私有守护进程 |
| 0311-D26 | `apps/desktop/tests/smoke-daemon.spec.ts` | 新增：起不来时打包失败，并把守护进程的日志打出来 |
| 0311-D26 | `apps/desktop/scripts/smoke-packaged-runtime.ts` | 打包后固定跑一次私有守护进程的冒烟，失败就算打包失败 |
| 0311-D26 | `apps/desktop/tests/daemon-compiler.spec.ts` | 新增：放的是守护进程自己那一版，位置对、能执行，缺了就打包失败 |
| 0310-D7 | `apps/desktop/tests/prepare-package-set.spec.ts` | 扩充原品牌夹具，逐个漏掉私有包时拒绝选择，原断言保留 |
| 0313-D57 | `packages/client/ui-action-cards/src/client/SettingsRow.tsx` | 去掉 `delayMs={300}`：悬停改统一 0.5 秒；它是点开钉住的说明，点击照样马上出 |
| 0313-D57 | `packages/client/ui-agent-preset/src/client/AgentPresetSection.tsx` | 去掉 `delayMs={400}`（截断描述的全文）：悬停改统一 0.5 秒 |
| 0313-D57 | `packages/client/ui-agent-preset/tests/section.client.spec.tsx` | 悬停时间按统一 0.5 秒推 |
| 0313-D57 | `packages/client/ui-agent-team/src/client/TeamBoard.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-attachment/src/client/ComposerAttachments.tsx` | 去掉两处 `delayMs={300}`：悬停改统一 0.5 秒；拒绝原因是点开钉住的说明，点击照样马上出 |
| 0313-D57 | `packages/client/ui-attachment/tests/composer-attachments.client.spec.tsx` | 悬停时间按统一 0.5 秒推 |
| 0313-D57 | `packages/client/ui-chat/src/client/chat/CompactionItem.tsx` | 去掉 `delayMs={200}`：悬停改统一 0.5 秒 |
| 0313-D57 | `packages/client/ui-chat/src/client/chat/StatsPills.tsx` | 截断读数的提示设置去掉 `delayMs: 200`：悬停改统一 0.5 秒；点开钉住照样马上出 |
| 0313-D57 | `packages/client/ui-chat/tests/chat-stats.client.spec.tsx` | 悬停时间按统一 0.5 秒推，用例名跟着改 |
| 0313-D57 | `packages/client/ui-conversation/src/client/queue/QueueDock.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-conversation/src/client/skeleton/ContextMeter.tsx` | 去掉 `delayMs={200}`：悬停改统一 0.5 秒 |
| 0313-D57 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-conversation/tests/context-meter.client.spec.tsx` | 悬停时间按统一 0.5 秒推 |
| 0313-D57 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 读视图页签的提示改用键盘聚焦 |
| 0313-D57 | `packages/client/ui-dockkit/src/client/components/FloatLayer.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-dockkit/src/client/components/TabPanel.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-entry-customization/src/client/EntryMenuContent.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-open-in-app/src/client/OpenTargetButton.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-plugin-manager/README.i18n.yaml` | 同步刷新按钮说明的翻译记录 |
| 0313-D57 | `packages/client/ui-plugin-manager/README.md` | 刷新按钮的提示：悬停 0.5 秒出，键盘聚焦马上出 |
| 0313-D57 | `packages/client/ui-plugin-manager/README.zh.md` | 同英文：刷新按钮的提示键盘聚焦马上出 |
| 0313-D57 | `packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx` | 去掉 `delayMs`、`focusDelayMs`：悬停统一 0.5 秒、键盘聚焦马上出；插件说明（原 300）是点开钉住的，点击照样马上出 |
| 0313-D57 | `packages/client/ui-plugin-market/src/client/DiscoverSection.tsx` | 去掉 `delayMs`（两处原 300）：悬停改统一 0.5 秒 |
| 0313-D57 | `packages/client/ui-primitives/README.i18n.yaml` | 同步提示气泡说明的翻译记录 |
| 0313-D57 | `packages/client/ui-primitives/README.md` | 说明提示气泡的统一时延、换邻、拖动不出、按下收起、禁用控件照样出、第二行 `detail`、默认下方隔 6，快捷键改成淡色文字 |
| 0313-D57 | `packages/client/ui-primitives/README.zh.md` | 同英文：提示气泡的统一时延、换邻、拖动、`detail`、默认方向和间距、快捷键样子 |
| 0313-D57 | `packages/client/ui-primitives/src/client/MenuRow.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-primitives/src/client/ShortcutKeys.module.css` | 提示里的快捷键改成系统字体的淡色文字，不画键帽；删掉合并键帽的样式 |
| 0313-D57 | `packages/client/ui-primitives/src/client/ShortcutKeys.tsx` | 提示变体不再给加号组合套一个键帽块，说明跟着改 |
| 0313-D57 | `packages/client/ui-primitives/src/client/Tooltip.module.css` | 气泡照 S6 `.tip`：内边距 5/9、圆角 6、12px 字、描边和阴影走主题、90 毫秒淡入；有第二行时上下排、宽到 260 换行，第二行淡色 |
| 0313-D57 | `packages/client/ui-primitives/src/client/Tooltip.tsx` | 提示气泡从根上改成 S6 的 `.tip`：悬停停 0.5 秒才出（去掉 `delayMs`、`focusDelayMs`，键盘聚焦马上出），离开一个出着的气泡 150 毫秒内移到旁边的锚点马上出，按住键经过不出、按下锚点收起；默认放下方隔 6；新增第二行 `detail` |
| 0313-D57 | `packages/client/ui-primitives/tests/code-card-controls.client.spec.tsx` | 悬停用例用假时钟推 0.5 秒，顺带断言移到旁边按钮马上出 |
| 0313-D57 | `packages/client/ui-primitives/tests/hover-card-group.client.spec.tsx` | 测试里的提示不再传 `delayMs` |
| 0313-D57 | `packages/client/ui-primitives/tests/hover-card.client.spec.tsx` | 卡里的提示按 0.5 秒推时间再断言 |
| 0313-D57 | `packages/client/ui-primitives/tests/tooltip.client.spec.tsx` | 全文件用假时钟：悬停按 0.5 秒推时间；去掉聚焦时延的用例改成聚焦马上出；新增换邻、换邻随卸载失效、按住经过不出、按下收起、禁用控件出、第二行用例；默认方向和间距的期望值跟着改 |
| 0313-D57 | `packages/client/ui-schedule/src/client/TaskDetail.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-session-panel/src/client/ActivitySection.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-session-panel/src/client/ProjectRow.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-session-panel/src/client/SessionPanelToggle.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-session-panel/tests/components.client.spec.tsx` | 测试里的提示不再传 `delayMs` |
| 0313-D57 | `packages/client/ui-settings-models/src/client/ModelReasoningEfforts.tsx` | 去掉 `delayMs={0}`、`focusDelayMs={0}`：悬停改统一 0.5 秒，键盘聚焦本来就马上出；它是点开钉住的说明，点击照样马上出 |
| 0313-D57 | `packages/client/ui-settings-models/src/client/ProviderEditor.tsx` | 去掉 `delayMs={0}`、`focusDelayMs={0}`：悬停改统一 0.5 秒，键盘聚焦本来就马上出；钥匙说明是点开钉住的，点击照样马上出 |
| 0313-D57 | `packages/client/ui-settings-models/tests/components.client.spec.tsx` | 读钥匙说明改用键盘聚焦（马上出），不再靠悬停马上出 |
| 0313-D57 | `packages/client/ui-shortcuts/tests/reference.client.spec.tsx` | 读入口按钮的提示改用键盘聚焦（它本来就聚焦着） |
| 0313-D57 | `packages/client/ui-sidebar-browser/src/client/view/BrowserBody.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-documentpreview/src/client/TextPreview.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-documentpreview/src/client/excel/excel.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-documentpreview/src/client/office/FontNotice.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-documentpreview/tests/code-body.client.spec.tsx` | 读复制按钮的提示改用键盘聚焦 |
| 0313-D57 | `packages/client/ui-sidebar-documentpreview/tests/source-body.client.spec.tsx` | 读复制、查找按钮的提示改用键盘聚焦 |
| 0313-D57 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 去掉 `delayMs={300}`：悬停改统一 0.5 秒；它是点开钉住的说明，点击照样马上出 |
| 0313-D57 | `packages/client/ui-sidebar-files/src/client/FilesBody.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-files/src/client/NavigatorToggle.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-right/src/client/shell/ExpandButton.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar-terminal/src/client/TerminalHandBack.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar/src/client/HeaderLeadingControls.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-sidebar/src/client/SidebarRoot.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-subagent/src/client/SubagentCatalog.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-subagent/src/client/SubagentRowActions.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-theme/src/styles/base.css` | 加快捷键字体 `--dsh-font-family-keys`（系统字体），提示里的 ⌘ ⇧ 不随正文字体变形 |
| 0313-D57 | `packages/client/ui-theme/src/styles/design-platform.css` | 提示令牌：删掉键帽底色 `--dsw-alias-tooltip-key-bg`，加描边、阴影、快捷键字色、第二行字色四个，浅色深色各一份 |
| 0313-D57 | `packages/client/ui-theme/tests/expected/radius-exceptions.expected.json` | 提示气泡的 6px 圆角（S6 `.tip`）记成例外 |
| 0313-D57 | `packages/client/ui-trajectory/src/client/TrajectoryTimeline.tsx` | 删掉自己的 `TIMELINE_TOOLTIP_DELAY_MS`（500）和两处 `delayMs`，时延归 `Tooltip` |
| 0313-D57 | `packages/client/ui-trajectory/tests/table.client.spec.tsx` | 用假时钟按 0.5 秒推时间再断言提示 |
| 0313-D57 | `packages/client/ui-workspace/src/client/rows/Rows.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-workspace/src/client/session-actions/ArchiveSession.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-workspace/src/client/session-actions/PinSession.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/client/ui-workspace/tests/rows.client.spec.tsx` | 测试里的提示不再传 `delayMs` |
| 0313-D57 | `packages/experimental/client-ui-connectors/src/client/CustomServersSection.tsx` | 去掉 `delayMs={300}`：悬停改统一 0.5 秒 |
| 0313-D57 | `packages/experimental/client-ui-connectors/src/client/ServerDetail.tsx` | 去掉 `delayMs`（含一处原 200 的截断结果）：悬停改统一 0.5 秒；截断结果是点开钉住的，点击照样马上出 |
| 0313-D57 | `packages/experimental/client-ui-exec-host/src/client/ExecHostOption.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-exec-host/src/client/ExecHostRow.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/BranchPicker.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ChangeRequestCard.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ChangeRequestOverview.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ChangeStatus.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ChangedFiles.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ChangesTab.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/CommitMenu.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/DiffFile.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/EnvironmentRows.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/FileLabel.tsx` | 删掉自己的 `TOOLTIP_DELAY_MS`（500）和 `delayMs`，时延归 `Tooltip` |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/HostSettings.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ReasonButton.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ReviewControls.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ReviewThreads.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ThreadList.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/ViewOptionsMenu.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/WorktreeToggle.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/src/client/review-page/ReviewDetail.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/client-ui-forge/tests/review-detail.client.spec.tsx` | 合并按钮的提示按 0.5 秒推时间 |
| 0313-D57 | `packages/experimental/client-ui-office-frame-forwarding/src/client/SheetTabs.tsx` | 去掉 `delayMs={400}`：悬停改统一 0.5 秒 |
| 0313-D57 | `packages/experimental/client-ui-office-frame-forwarding/src/client/primitives/FileToolbar.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/session-inspector/tests/table.client.spec.tsx` | 用假时钟按 0.5 秒推时间再断言提示 |
| 0313-D57 | `packages/experimental/timeline/src/client/TaskCard.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/experimental/timeline/src/client/TaskDock.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D57 | `packages/extensions/ui-cordis/src/client/CordisPanel.tsx` | 去掉 `Tooltip` 的 `delayMs`：悬停时延由 `Tooltip` 统一定成 0.5 秒（S6），调用处不再各传一份 |
| 0313-D60 | `tsconfig.base.json` | 画布的联动类表和地址认类 `@openatelier/canvas/client/link-classes` 按导出子路径加编译路径，打开桥认地址时复用它 |
| 0313-D59 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 新会话 `session.new` 的默认键改成 ⇧⌘N（网页 ⌥⇧⌘N，Chrome 不让网页拿 ⇧⌘N），照画布交互规格 6.1 的全局快捷键表 |
| 0313-D59 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | 新会话的用例按 ⇧⌘N / ⌥⇧⌘N 按键、断言 aria 键名 |
| 0313-D59 | `apps/web/tests/shortcuts-workspace.e2e.ts` | 非 macOS 分支按新会话的新默认键 ⌥⇧⌘N |
| 0313-D81 | `packages/client/ui-primitives/src/client/tooltip-placement.ts` | 左右放置也用 `gap`（原来写死 10）：OA 竖栏按钮的提示朝画布那边，跟上下一样隔 6（S6） |
| 0313-D81 | `packages/client/ui-primitives/src/client/Tooltip.tsx` | `gap` 的说明改成四个方向都用它 |
| 0313-D81 | `packages/client/ui-primitives/README.md` | 说明四个方向都隔 `gap` |
| 0313-D81 | `packages/client/ui-primitives/README.zh.md` | 同英文：四个方向都隔 `gap` |
| 0313-D81 | `packages/client/ui-primitives/README.i18n.yaml` | 同步上面说明的翻译记录 |
| 0313-D81 | `packages/client/ui-primitives/tests/tooltip-placement.spec.ts` | 左右放置的坐标按隔 8（用例的 `gap`）改期望 |
| 0313-D81 | `packages/client/ui-primitives/tests/tooltip.client.spec.tsx` | 左右放置的坐标按默认隔 6 改期望 |
| 0313-D62 | `packages/client/ui-subagent/src/client/index.ts` | 导出 `parseSubagentChatAddress`：对话组件在画布上收「子 agent」这一类联动时，照子 agent 自己的地址规则解出会话，不另写一份 |
| 0313-D62 | `tsconfig.base.json` | 给 `@deepseek-ai/dsh-client-ui-subagent/client` 加编译路径，对话组件 import 上面那个导出 |
| 0313-D63 | `packages/client/ui-sidebar-right/src/client/service.ts` | 接手打开的一方可选收 `point`；新 `pointResource(address, { origin })` 把指针指着的资源链接交给它，好让画布照联动线画出这个链接会开到哪张卡；没人接手时什么也不做 |
| 0313-D63 | `packages/client/ui-sidebar-right/src/client/index.ts` | 导出 `SidebarRightPointRequest` 类型 |
| 0313-D63 | `packages/client/ui-sidebar-right/tests/open-handler.client.spec.ts` | 加一条：指着的链接交给带 `point` 的接手者，没有接手者或接手者不收时什么也不做，原用例不动 |
| 0313-D63 | `packages/client/ui-sidebar-right/README.md` | 「接手打开」一段末尾加一句 `point` / `pointResource` |
| 0313-D63 | `packages/client/ui-sidebar-right/README.zh.md` | 同上，中文 |
| 0313-D63 | `packages/client/ui-sidebar-right/README.i18n.yaml` | 重记中英配对 |
| 0313-D63 | `packages/client/ui-primitives/src/client/markdown/MarkdownDelegate.tsx` | `openFile` 的选项加 `preferNewPane`（新类型 `MarkdownOpenFileOptions`）；加可选 `pointFile`（收路径，指针离开时收 undefined） |
| 0313-D63 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 本地文件链接 ⇧ 点、中键点给 `openFile` 带 `preferNewPane: true`（中键按下不起浏览器自动滚动）；指针进出链接、链接消失时调 `pointFile` |
| 0313-D63 | `packages/client/ui-primitives/src/client/index.ts` | 导出 `MarkdownOpenFileOptions` 类型 |
| 0313-D63 | `packages/client/ui-primitives/tests/markdown-file-links.client.spec.tsx` | 加两条：⇧ 点 / 中键点并排打开、指着链接的进出和消失，原用例不动 |
| 0313-D63 | `packages/client/ui-primitives/README.md` | Markdown 导航一段加一句 ⇧ 点 / 中键点和 `pointFile` |
| 0313-D63 | `packages/client/ui-primitives/README.zh.md` | 同上，中文 |
| 0313-D63 | `packages/client/ui-primitives/README.i18n.yaml` | 重记中英配对 |
| 0313-D63 | `packages/client/ui-chat/src/client/contract/slots.ts` | `OpenFileOptions` 加 `preferNewPane`；对话视图注入加可选 `pointFile` |
| 0313-D63 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 把 `pointFile` 交给 Markdown 导航 |
| 0313-D63 | `packages/client/ui-chat/src/client/apply.ts` | `openFile` 把 `preferNewPane` 照传给 `openResource`；`pointFile` 照点击会开的同一个地址调 `pointResource` |
| 0313-D63 | `packages/client/ui-chat/tests/apply-inject.client.spec.tsx` | 假右栏加 `pointResource`；文件打开那条用例后面加 `preferNewPane` 和指着链接的断言，原断言保留 |
| 0313-D66 | `packages/client/ui-reference/src/client/chat-targets.ts` | 新文件：`ctx.referenceChatTargets`，宿主登记一个「选对话的人」，文件菜单的「添加到对话」照它列出可选的对话 |
| 0313-D66 | `packages/client/ui-reference/src/client/context-menu.ts` | 有选对话的人登记时这一项写「添加到对话…」带子菜单（它给的各个对话），选了交给那一项的 add；没人登记时照原样（仍同步给出） |
| 0313-D66 | `packages/client/ui-reference/src/client/index.ts` | 提供 `referenceChatTargets` 服务、声明到 Context、导出它的类型，传给文件菜单 |
| 0313-D66 | `packages/client/ui-reference/src/client/locales.ts` | 八种语言各加 `menu.addToChatChoose`（「添加到对话…」） |
| 0313-D66 | `packages/client/ui-reference/tests/context-menu.client.spec.ts` | 夹具多传一个 ReferenceChatTargets；加一条：登记后出子菜单、选了交给那一项、撤销后回原样；原用例不动 |
| 0313-D66 | `packages/client/ui-reference/README.md` | 文件菜单一段后加一段「选对话的人」 |
| 0313-D66 | `packages/client/ui-reference/README.zh.md` | 同上，中文 |
| 0313-D66 | `packages/client/ui-reference/README.i18n.yaml` | 重记中英配对 |
| 0313-D66 | `tsconfig.base.json` | 给 `@deepseek-ai/dsh-client-ui-reference/client` 加编译路径，宿主 import 选对话那一套的类型 |
| 0313-D66 | `scripts/gen-cordis-catalog.ts` | SERVICE_WALK_EXEMPTIONS 加 `referenceChatTargets`，API 归 ui-reference 的 README |
| 0313-D71 | `packages/client/ui-reference/src/client/chat-targets.ts` | 选对话的人给的每一项多可选 `headingBefore`、`disabledReason`、`note`、`noteStyle`；`choices` 多传第三个参数 `file`（被右键的文件叫什么，好写「把 X 添加到哪个对话」）；导出 `ReferenceChatFile` |
| 0313-D71 | `packages/client/ui-reference/src/client/context-menu.ts` | 子菜单各项照传这几样；问选对话的人时带上文件名 |
| 0313-D71 | `packages/client/ui-reference/src/client/index.ts` | 导出 `ReferenceChatFile` 类型 |
| 0313-D71 | `packages/client/ui-reference/tests/context-menu.client.spec.ts` | 选对话那条加：文件名传到了、标题和标签和原因照传到菜单 |
| 0313-D71 | `packages/client/ui-reference/README.md` | 「选对话的人」一段补 `choices(origin, signal, file)` 和各项能带的东西 |
| 0313-D71 | `packages/client/ui-reference/README.zh.md` | 同上，中文 |
| 0313-D71 | `packages/client/ui-reference/README.i18n.yaml` | 重记中英配对 |
| 0313-D75 | `packages/client/ui-reference/src/client/chat-targets.ts` | 选对话的人多可选 `icon`：它在时「添加到对话…」这一行用它的图标（画布用对话的种类图标，照 S9 七） |
| 0313-D75 | `packages/client/ui-reference/src/client/context-menu.ts` | 有选对话的人时这一行取它的 icon，没给就照旧用加号 |
| 0313-D75 | `packages/client/ui-reference/tests/context-menu.client.spec.ts` | 选对话那条加：这一行用了选对话的人的图标，撤销后回到加号 |
| 0313-D75 | `packages/client/ui-reference/README.md` | 「选对话的人」一段补 `icon` |
| 0313-D75 | `packages/client/ui-reference/README.zh.md` | 同上，中文 |
| 0313-D75 | `packages/client/ui-reference/README.i18n.yaml` | 重记中英配对 |
| 0313-D83 | `tsconfig.base.json` | 键的造法从画布挪到外壳（外壳要用它登记 ⇧⌘\ 藏起所有栏，外壳在画布之下、画布和搜索本来就引外壳）：加 `@openatelier/shell/client/command-keys` 的编译路径，删掉画布的 `/client/command-keys` |
| 0313-D122 | `packages/client/ui-theme/tests/scrollbar-styles.client.spec.ts` | 我们的规矩优先：直接给 `::-webkit-scrollbar-thumb` 上 l2 那一对颜色（`background-color`，`:hover` 用 hover 那一档）也算这张表面重绑过滚动条，新加一条检查颜色只能是这一对。画布的卡在 hover 时改会继承的变量，长对话卡每次进出要整卡重算 25～33ms，所以改成直接给伪元素上色 |
| 0313-D125 | `packages/client/shortcuts/src/binding.ts` | 键帽照画布交互规格第 6 节：小键盘 + −（NumpadAdd、NumpadSubtract）能登记；⇧ 加 = 写「+」（⇧⌘+）；减号写「−」；Mac 上 Delete 写 ⌦、Enter 写 ↩；`presentBinding` 收当前语言的键名（`SpokenKeyNames`），读屏照旧用标准键名（+ 读 Plus、− 读 -） |
| 0313-D125 | `packages/client/shortcuts/src/client/key-names.ts` | 新文件：键帽里写成词的键、各语言的写法（空格是「空格」），命名空间 `shortcuts-keys` |
| 0313-D125 | `packages/client/shortcuts/src/client/registry.ts` | 收「当前语言的键名」，每次刷新目录时读，键帽跟着语言走 |
| 0313-D125 | `packages/client/shortcuts/src/client/index.ts` | 注册键名词典、登记命名空间类型，把当前语言的键名交给 registry 和 `describeBinding` |
| 0313-D125 | `packages/client/shortcuts/tests/registry.client.spec.ts` | 加：Delete ⌦、Enter ↩、⇧= 写 +、减号写 −、小键盘 + − 是单独的键、键帽用当前语言、换语言刷新后跟着换 |
| 0313-D125 | `packages/client/shortcuts/tests/key-names.client.spec.ts` | 新文件：每种语言都给每个写成词的键一个叫法，中文空格是「空格」 |
| 0313-D125 | `packages/client/shortcuts/README.md` | 写清键帽：Mac 上 ⌫ ⌦ ↩、⇧= 写 +、减号写 −、Space 这类按界面语言写、读屏用标准键名 |
| 0313-D125 | `packages/client/shortcuts/README.zh.md` | 同上，中文；也去掉已拿掉的分栏 Mod+Backslash、全屏 Mod+Alt+Enter 两处说法 |
| 0313-D125 | `packages/client/shortcuts/README.i18n.yaml` | 重记中英配对 |
| 0313-D125 | `packages/client/ui-shortcuts/src/client/Reference.tsx` | 快捷键速查里固定键也按绑定的键名（修饰键 + 键名，如 meta+Enter）可搜：Mac 上 Enter 写成 ↩ 以后搜「Enter」照样找得到 |
| 0313-D125 | `packages/client/shortcuts/package.json` | 开发依赖加 `@deepseek-ai/dsh-client-ui-slots`：client 入口要登记命名空间 `shortcuts-keys` 的类型（只用类型，不进运行时依赖） |
| 0313-D131 | `packages/client/ui-shortcuts/src/client/fixed.ts` | 菜单的固定键「选择菜单项」键帽从绑定算（`describeBinding`），Mac 上单个 Enter 写 ↩，跟带修饰键的 ⌘↩ ⇧↩ 一致；`fixedCommands` 多收 `describeBinding` |
| 0313-D131 | `packages/client/ui-shortcuts/src/client/index.ts` | 把 `describeBinding` 交给 `fixedCommands` |
| 0313-D131 | `packages/client/ui-shortcuts/tests/reference.client.spec.tsx` | 加：菜单的固定 Enter 在 Mac 上写 ↩、Windows 上写 Enter；`fixedCommands` 调用带上 `describeBinding` |
| 0313-D131 | `packages/client/ui-shortcuts/tests/editor.client.spec.tsx` | `fixedCommands` 调用带上 `describeBinding` |
| 0313-D131 | `packages/client/ui-approval/src/client/index.ts` | 固定键「允许」的键帽从绑定算，Mac 上写 ↩ |
| 0313-D131 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 假快捷键服务补 `describeBinding` |
| 0313-D131 | `packages/client/ui-conversation/src/client/apply.ts` | 固定键「发送消息」的键帽从绑定算，Mac 上写 ↩（换行 ⇧↩、⌘↩ 原来就这样算） |
| 0313-D132 | `apps/desktop/src/main.ts` | S15 四：红绿灯组左上角 (16, 18) → (16, 13)，竖直居中在 OpenAtelier 高 40 的顶上一行（直径 14，圆心 y = 20） |
| 0313-D132 | `apps/desktop/tests/welcome-startup.spec.ts` | 窗口选项里的红绿灯位置跟着改成 (16, 13) |
| 0313-D132 | `packages/client/ui-theme/tests/app-region-styles.client.spec.ts` | CHROME_ROWS 加 OpenAtelier 顶上一行的拖动带（`oa/shell` 的 `.windowDrag`，高 40，S15 一） |
| 0313-D135 | `scripts/gen-cordis-catalog.ts` | 栏藏没藏、哪一边栏滑出来 `ctx.barVisibility`（拖卡时画布重读盖住画布的框）是浏览器服务，登记由外壳包 README 承担文档 |
| 0313-D127 | `packages/client/ui-workspace/src/client/shortcuts.ts` | 画布交互规格 6.5：搜会话（⌘K）、加工作区（⌘O）两条命令不再登记（会话从 ⇧⌘F 搜；OpenAtelier 还没有目录选择器，等有了再从 ⇧⌘F 加回来）；只给加工作区用的 addReason 删掉 |
| 0313-D127 | `packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx` | 去掉找这两条命令键帽的查找和 aria-keyshortcuts（命令不在了） |
| 0313-D127 | `packages/client/ui-workspace/src/client/locales.ts` | 删只有 addReason 用的 shortcut.noPicker、shortcut.directoryBusy（八语） |
| 0313-D127 | `packages/client/ui-workspace/tests/shortcuts.client.spec.ts` | 两条命令的用例删掉；改成断言 ⌘K、⌘O 没人接 |
| 0313-D127 | `packages/client/ui-workspace/README.md` | 快捷键速查里不再有搜索会话、添加工作区，去掉 Mod+K |
| 0313-D127 | `packages/client/ui-workspace/README.zh.md` | 同上，中文 |
| 0313-D127 | `packages/client/ui-workspace/README.i18n.yaml` | 重记中英配对 |
| 0313-D127 | `packages/client/ui-sidebar-right/src/client/shortcuts.ts` | 画布交互规格 6.5：展开收起右侧栏（⌥⌘B）、分栏（⌘\）、面板全屏（⌥⌘↩）三条命令不再登记（画布版没有右侧栏和窗格；插件本身留着，画布打开资源用它的接口）；只给它们用的 reason 删掉 |
| 0313-D127 | `packages/client/ui-sidebar-right/src/client/locales.ts` | 删只有这三条命令用的 command.* 文案（budget、collapsed、empty、float、fullscreen、noSession、toggle、width，八语） |
| 0313-D127 | `packages/client/ui-sidebar-right/tests/focus.client.spec.ts` | 这三条命令的用例删掉；网页默认键那条只剩关页面、刷新 |
| 0313-D127 | `packages/client/ui-open-in-app/src/client/index.ts` | 在本地打开去掉默认键（原来网页 ⇧⌘O 占了全局的 ⇧⌘），命令留着，从 ⇧⌘F 的命令页签用 |
| 0313-D127 | `packages/client/ui-open-in-app/tests/browser-plugin.client.spec.ts` | 断言这条命令没有默认键 |
| 0313-D127 | `packages/client/ui-open-in-app/README.md` | 写清没有默认键、从命令列表执行 |
| 0313-D127 | `packages/client/ui-open-in-app/README.zh.md` | 同上，中文 |
| 0313-D127 | `packages/client/ui-open-in-app/README.i18n.yaml` | 重记中英配对 |
| 0313-D127 | `packages/client/ui-shortcuts/src/client/Reference.tsx` | 快捷键速查的排序表去掉拿掉的五条命令 |
| 0313-D127 | `packages/client/ui-shortcuts/tests/reference.client.spec.tsx` | 排序那条的期望跟着去掉这五条 |
| 0313-D127 | `packages/client/ui-sidebar-right/src/client/shell/ExpandButton.tsx` | 展开按钮不再找右侧栏开关命令的键帽（命令不在了），也不再要快捷键目录 |
| 0313-D127 | `packages/client/ui-sidebar-right/src/client/index.ts` | 展开按钮的注册不再注入快捷键目录 |
| 0313-D127 | `packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx` | 面板全屏、收起按钮不再找这两条命令的键帽；分栏按钮的提示不再带分栏命令的键 |
| 0313-D127 | `packages/client/ui-sidebar-right/src/client/labels.ts` | dockLabels 去掉分栏键帽那个参数 |
| 0313-D127 | `packages/client/ui-sidebar-right/tests/apply.client.spec.ts` | 断言展开按钮不再注入东西 |
| 0313-D127 | `packages/client/ui-sidebar-right/tests/expand-button.client.spec.tsx` | 删「显示展开键帽」那条，夹具不再给快捷键目录 |
| 0313-D127 | `packages/client/ui-sidebar-right/tests/seat.client.spec.tsx` | 删分栏、全屏、收起键帽的两条 |
| 0313-D167 | `scripts/gen-cordis-catalog.ts` | 通知包的 `ctx.notices`、`ctx.noticeCenter` 是浏览器服务，登记由通知包 README 承担文档 |
| 0313-D167 | `scripts/verify-package-readme-model-experience.ts` | 登记通知包说明的模型体验（只在浏览器里画，不进模型） |
| 0311-D23 | `scripts/verify-package-readme-model-experience.ts` | 登记 Claude 模块说明的模型体验 |
| 0311-D140 | `scripts/verify-package-readme-model-experience.ts` | 登记 Codex 模块说明的模型体验 |
| 0313-D97 | `tsconfig.base.json` | 「隔了多久、是不是同一天」从对话包挪到外壳，会话面板和通知中心共用一份、各自配字：加 `@openatelier/shell/client/relative-time` 的编译路径 |
| 0313-D241 | `tsconfig.base.json` | 画布色块和「去哪一张 / 已经开着」选择器各收成一份：加 `@openatelier/ui-brand/client/canvas-square`、`@openatelier/shell/client/place-chooser` 的编译路径 |
| 0311-D23 | `tsconfig.base.json` | 登记 `@openatelier/agent-claude` |
| 0311-D140 | `tsconfig.base.json` | 登记 `@openatelier/agent-codex` |
| 0323-D41 | `tsconfig.base.json` | 加 `@openatelier/chat-composer-model/unassigned-workspace` 的编译路径：哪个是「不放项目」的工作区只在一处判断 |
| 0313-D261 | `apps/desktop/src/backend-revival.ts` | 新增：后台退出或起不来不弹框，写诊断报告，一秒后重新拉起；两分钟里第 3 次退出就不再拉，窗口照 S16 四说连不上后台（S16 三） |
| 0313-D261 | `apps/desktop/src/main.ts` | 后台状态变 error 交给重拉，不进原生恢复框；重拉沿用上次就绪的端口，被别的程序占了才换空闲端口并重新加载页面；刚打开起不来先把窗口（等待页）显示出来，boot IPC 等到后台下一次就绪；装更新失败后拉回后台又失败也照此重拉 |
| 0313-D261 | `apps/desktop/src/host-process.ts` | 宿主进程选项加 `port`，有就给后台传 `--port` |
| 0313-D261 | `apps/desktop/src/startup-error.ts` | 加 `isAddressInUse`：认出后台监听端口被占 |
| 0313-D261 | `apps/desktop-host/src/index.ts` | 后台认 `--port`（0 到 65535，默认 0 随机），重拉时沿用旧端口 |
| 0313-D261 | `apps/desktop/tests/backend-revival.spec.ts` | 钉住：退出写报告、一秒后重拉；停机时只记不拉；两分钟里第 3 次不再拉、只数两分钟内的；等下一次就绪 |
| 0313-D261 | `apps/desktop/tests/main-startup.spec.ts` | 后台退出、起不来、装更新后拉回失败都不弹框：同端口重拉不重载页面、第 3 次不再拉、端口被占换端口重载、起不来显示等待页且 boot IPC 等下一次就绪；恢复框按钮那组改由渲染进程崩溃触发 |
| 0313-D261 | `apps/desktop/tests/host-process.spec.ts` | 钉住 `port` 传成后台的 `--port` |
| 0313-D261 | `apps/desktop/README.md` | 原生恢复只管窗口本身的故障；后台退出或起不来不弹框、直接重拉 |
| 0313-D261 | `apps/desktop/README.zh.md` | 同上（中文） |
| 0313-D261 | `apps/desktop/README.i18n.yaml` | 重记翻译对照 |
| 0313-D261 | `apps/desktop/docs/diagnostics/README.md` | 恢复框的触发去掉后端；加一段后台退出、起不来怎么重拉（端口、等待页、两分钟三次） |
| 0313-D261 | `apps/desktop/docs/diagnostics/README.zh.md` | 同上（中文） |
| 0313-D261 | `apps/desktop/docs/diagnostics/README.i18n.yaml` | 重记翻译对照 |
| 0313-D262 | `apps/desktop-host/src/index.ts` | `--port` 不合法时的内置错误标上 `plain-error`：这个参数只由桌面主进程写 |
| 0313-D263 | `apps/desktop/src/fatal-recovery.ts` | 删「端口被占」那一支（专门文案、少一个按钮）：只有后台监听失败才会走到，后台失败已不进这个框（D261） |
| 0313-D263 | `apps/desktop/src/locale.ts` | 删八种语言的 `startupAddressInUse` 和它的产品名替换 |
| 0313-D263 | `apps/desktop/tests/fatal-recovery.spec.ts` | 删端口被占的三条用例 |
| 0313-D263 | `apps/desktop/tests/locale.spec.ts` | 删 `startupAddressInUse` 的三条断言 |
| 0313-D263 | `apps/desktop/docs/diagnostics/README.md` | 删端口被占对话框那句 |
| 0313-D263 | `apps/desktop/docs/diagnostics/README.zh.md` | 同上（中文） |
| 0313-D263 | `apps/desktop/docs/diagnostics/README.i18n.yaml` | 重记翻译对照 |
| 0313-D238 | `packages/client/web/src/boot-screen.ts` | `BootScreen` 去掉 `hostReady`：产品的启动屏从打开窗口一直数到交接，不再分等后台、加载插件（S16 二，过目单 154）；`PlainBootScreen` 跟着删 |
| 0313-D238 | `packages/client/web/src/boot.ts` | `run()` 等到 `__DSH_BOOT_READY__` 后不再调 `hostReady` |
| 0313-D238 | `packages/client/web/tests/boot.client.spec.ts` | 去掉 `hostReady` 的时机断言 |
| 0313-D238 | `packages/client/web/README.md` | 启动屏只收 handOff / fail |
| 0313-D238 | `packages/client/web/README.zh.md` | 同上，中文 |
| 0313-D238 | `packages/client/web/README.i18n.yaml` | 重记翻译对 |
| 0313-D238 | `apps/web/src/main.ts` | 交给启动屏 `session`（sessionStorage）和 `reloadWhenReachable`：「重试」先用同源请求探页面的来源（不走缓存、3 秒超时），答得上才重新载入整页 |
| 0313-D284 | `apps/web/src/main.ts` | `reloadWhenReachable` 拆成 `isSourceReachable`（只探来源）和 `reload`：要不要重新载入由启动屏定，问来源那会儿应用已经起来了就不再重新载入（测试员四任 12-18：重试后放开启动关卡，画布出来又被整页重载） |
| 0313-D232 | `packages/api/session-controller/src/client/sessions/projection-store.ts` | 投影仓加第三种行 previous（上一代 Host 留下的）：读得到、不带序号、新一代的任何写入都压过它；`keepUntilAnswered` 把行降成 previous，`dropUnanswered` 丢掉剩下的；seed 连 previous 一起丢。重连时卡名、会话标题不再闪成默认名 |
| 0313-D232 | `packages/api/session-controller/src/client/sessions/manager.ts` | `handleConnected` 不再清空投影仓，改成降成 previous；`refreshList` 新一代结果落地时同一拍先 `dropUnanswered` 再写列表块，新一代不认的标题照样丢 |
| 0313-D232 | `packages/api/session-controller/tests/projection-store.client.spec.ts` | 加：previous 行读得到、连着两次重连不叠、比旧序号低的新写入也压过它、新列表落地丢剩下的；seed 丢 previous |
| 0313-D232 | `packages/api/session-controller/tests/manager.client.spec.ts` | 加：重连到新列表落地之间标题不空，又断一次再连照旧，新列表落地后写新标题 |
| 0313-D232 | `packages/api/session-controller/tests/inbox-projection.client.spec.ts` | 「跨 Host 代替换冷 Session 的 Inbox」那两条：重连后到新一代回答前，断言改成上一代的值还读得到（最终替换的断言不变） |
| 0313-D232 | `packages/api/session-controller/README.md` | 重连那句改成：丢水位、值作为上一代的行留到新列表落地 |
| 0313-D232 | `packages/api/session-controller/README.zh.md` | 同上，中文 |
| 0313-D232 | `packages/api/session-controller/README.i18n.yaml` | 重记翻译对 |
| 0313-D234 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 由 `gen-cordis-inspect-catalog` 重新生成：会话投影仓多了 `keepUntilAnswered`、`dropUnanswered`（D232） |
| 0313-D324 | `apps/desktop/src/main.ts` | 审查 7.1：「重启后台」boot-restart 只收主窗口主框架的（跟产品 IPC 一样走 assertProductSender）；boot-failed 原来自己写的那份同样检查也改成它 |
| 0313-D324 | `apps/desktop/tests/main-startup.spec.ts` | 加：别的框架、别的窗口要重启被拒、主框架能重启；boot-failed 子框架被拒的说法跟着变成 unowned renderer |
| 0313-D326 | `packages/client/shortcuts/src/client/dom.ts` | 第五单：macOS 桌面版输入法组字时按的 ⌘ 组合（keyCode 229、isComposing），Chromium 只交给页面、不经 before-input-event 和菜单；DOM 这一侧只在这时、在局部处理器之前分派可配命令，其余照旧归原生输入 |
| 0313-D326 | `packages/client/shortcuts/src/client/native.ts` | 第五单：原生输入跟 DOM 共用一份 PressClaims，DOM 已经分派过的同一下不再执行 |
| 0313-D326 | `packages/client/shortcuts/src/client/press-claims.ts` | 第五单：新文件。同一下按键只分派一次（Chromium 收掉组字又带编辑命令时，会把同一下再转给原生输入）；导出的 take、chordOf 带说明句 |
| 0313-D326 | `packages/client/shortcuts/src/client/index.ts` | 第五单：建一份 PressClaims，交给原生和 DOM 两个适配器 |
| 0313-D326 | `packages/client/shortcuts/tests/composing-press.client.spec.ts` | 第五单：新用例。组字中的 ⌘ 组合由页面分派、在编辑器之前；其余归原生输入；Windows 不动；同一下只分派一次；松开或按了别的键算下一下 |
| 0313-D326 | `packages/client/shortcuts/tests/dom.client.spec.ts` | 第五单：installKeyboard 第四个参数从 true 改成 PressClaims |
| 0313-D326 | `packages/client/shortcuts/README.md` | 第五单：写上组字中 ⌘ 组合这一个例外 |
| 0313-D326 | `packages/client/shortcuts/README.zh.md` | 第五单：同上（中文） |
| 0313-D326 | `packages/client/shortcuts/README.i18n.yaml` | 第五单：重记翻译配对 |
| 0313-D326 | `apps/desktop/tests/keyboard.spec.ts` | 第五单：两处 installKeyboard 第四个参数从 true 改成跟原生输入共用的 PressClaims |
| 0313-D328 | `packages/client/ui-conversation/src/client/contract/input.ts` | 「ni'hao」复用：DraftInitializationOptions 加 releaseAttachments，只配 replace，去掉草稿的附件，提示词就是整份草稿（OA 新页签的草稿只认这张卡自己打的字，复用来的空白会话带的旧附件一并去掉） |
| 0313-D328 | `packages/client/ui-conversation/src/client/input/hub.ts` | 同上：requestDraftInitialization 遇 releaseAttachments + replace 先逐个 removeAttachment 再 releaseDraftAttachment，发送锁着时 remove 拒绝、附件留给那次发送 |
| 0313-D328 | `packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` | 加两条：不带 releaseAttachments 或发送锁着时附件留着；带了就清空并释放浏览器对象 |
| 0313-D328 | `packages/client/ui-workspace/README.md` | startSession 选项说明补 releaseAttachments（StartSessionOptions 继承 DraftInitializationOptions） |
| 0313-D328 | `packages/client/ui-workspace/README.zh.md` | 同上（中文） |
| 0313-D328 | `packages/client/ui-workspace/README.i18n.yaml` | 重记翻译配对 |
| 0313-D328 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 由 `gen-cordis-inspect-catalog` 生成：DraftInitializationOptions 多了 releaseAttachments |
| 0313-D331 | `packages/client/ui-theme/tests/app-region-styles.client.spec.ts` | 放大就是完全全屏（卡片实现规格 7）：OA 放大的单页签卡顶上那一行（canvas Canvas.module.css `.windowRow`，CardFrame.tsx 标 data-window-drag）登记进拖窗口行清单，高 40 |
| 0313-D331 | `scripts/gen-cordis-catalog.ts` | OA 外壳新的浏览器服务 barsAside（放大期间把栏拿掉）写进不投影的服务表，文档归外壳 README |
| 0321-D1083 | `.jscpd.json` | 忽略已拷入终端页签组件的 4 个 DSH 终端原文件；删 DSH 的 ui-sidebar-terminal 包时连同这些豁免一起去掉 |
| 0321-D1101 | `.jscpd.json` | 忽略已拷入浏览器页签组件的 14 个 DSH 浏览器原文件；删 DSH 的 ui-sidebar-browser 包时连同这些豁免一起去掉 |
| 0321-D1103 | `scripts/gen-cordis-catalog.ts` | OA 新的客户端浏览器服务 ctx.browser 写进不投影的服务表，文档归浏览器包 README |
| 0321-D1121 | `scripts/gen-cordis-catalog.ts` | 不投影的服务表里，外壳的画布颜色服务改名为 canvasTone（0313-D360 登记的那一项） |
| 0322-W1 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 警示写在命令前面，末尾露出来以前不能允许，回车也不行 |
| 0322-W1 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 有警示的卡占满宿主给的高度，警示不被压缩 |
| 0322-W1 | `packages/client/ui-approval/src/client/contract/slots.ts` | 说明警示要先看完，只能拒绝是因为显示的和批准的不一样 |
| 0322-W1 | `packages/client/ui-approval/src/client/locales.ts` | 没看完警示时按钮提示的八种语言文案 |
| 0322-W1 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对没看到警示末尾时按钮和回车都不放行 |
| 0322-W1 | `packages/client/ui-approval/README.md` | 说明 caution 和 rejectOnly |
| 0322-W1 | `packages/client/ui-approval/README.zh.md` | 说明 caution 和 rejectOnly |
| 0322-W1 | `packages/client/ui-approval/README.i18n.yaml` | 同步 caution 说明的翻译记录 |
| 0322-W3 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 带警示的卡只认允许按钮，在卡片别处按回车不算 |
| 0322-W3 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 带警示的卡里命令至少露三行 |
| 0322-W3 | `packages/client/ui-approval/src/client/contract/slots.ts` | 说明带警示时只能用按钮允许 |
| 0322-W3 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对带警示的卡在正文按回车不放行 |
| 0322-W3 | `packages/client/ui-approval/README.md` | 说明带警示时回车只在按钮上有效 |
| 0322-W3 | `packages/client/ui-approval/README.zh.md` | 说明带警示时回车只在按钮上有效 |
| 0322-W3 | `packages/client/ui-approval/README.i18n.yaml` | 同步回车说明的翻译记录 |
| 0322-W5 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 命令有地方就全露；命令和路径按原始顺序显示 |
| 0322-W8 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 按原始顺序显示改在路径的两段上才生效，警示也一样 |
| 0322-D2 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 允许方式的说明用正文字体，规则原文另起一行用等宽字体 |
| 0322-D2 | `packages/client/ui-approval/src/client/ApprovalPanel.module.css` | 说明和规则分成两种样式 |
| 0322-D2 | `packages/client/ui-approval/src/client/contract/slots.ts` | 允许方式多一项 rule，逐字显示放行的规则 |
| 0322-D2 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | 核对说明和规则分开显示 |
| 0322-D2 | `packages/client/ui-approval/README.md` | 说明 detail 和 rule 的区别 |
| 0322-D2 | `packages/client/ui-approval/README.zh.md` | 说明 detail 和 rule 的区别 |
| 0322-D2 | `packages/client/ui-approval/README.i18n.yaml` | 同步 rule 说明的翻译记录 |
| 0323-D1 | `packages/fs/fs/README.i18n.yaml` | 加 watchTree：目录下任意深度的出现、消失都通知；做不到的提供方直接拒绝，由调用方定时重看 |
| 0323-D1 | `packages/fs/fs/README.md` | 加 watchTree：目录下任意深度的出现、消失都通知；做不到的提供方直接拒绝，由调用方定时重看 |
| 0323-D1 | `packages/fs/fs/README.zh.md` | 加 watchTree：目录下任意深度的出现、消失都通知；做不到的提供方直接拒绝，由调用方定时重看 |
| 0323-D1 | `packages/fs/fs/src/index.ts` | 加 watchTree：目录下任意深度的出现、消失都通知；做不到的提供方直接拒绝，由调用方定时重看 |
| 0323-D1 | `packages/fs/fs-local/README.i18n.yaml` | Mac 和 Windows 用系统自带的整树监听，只开一个；Linux 上 Node 要给每个目录各开一个，所以拒绝 |
| 0323-D1 | `packages/fs/fs-local/README.md` | Mac 和 Windows 用系统自带的整树监听，只开一个；Linux 上 Node 要给每个目录各开一个，所以拒绝 |
| 0323-D1 | `packages/fs/fs-local/README.zh.md` | Mac 和 Windows 用系统自带的整树监听，只开一个；Linux 上 Node 要给每个目录各开一个，所以拒绝 |
| 0323-D1 | `packages/fs/fs-local/src/directory-watch.ts` | Mac 和 Windows 用系统自带的整树监听，只开一个；Linux 上 Node 要给每个目录各开一个，所以拒绝 |
| 0323-D1 | `packages/fs/fs-local/src/index.ts` | Mac 和 Windows 用系统自带的整树监听，只开一个；Linux 上 Node 要给每个目录各开一个，所以拒绝 |
| 0323-D1 | `packages/fs/fs-local/tests/directory-watch.spec.ts` | Mac 和 Windows 用系统自带的整树监听，只开一个；Linux 上 Node 要给每个目录各开一个，所以拒绝 |
| 0323-D2 | `packages/util/text-search/README.i18n.yaml` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D2 | `packages/util/text-search/README.md` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D2 | `packages/util/text-search/README.zh.md` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D2 | `packages/util/text-search/src/file-names.ts` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D2 | `packages/util/text-search/src/pinyin.ts` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D2 | `packages/util/text-search/tests/file-names.spec.ts` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D2 | `packages/util/text-search/tests/pinyin.spec.ts` | 文件夹那一段只看一次；拼音首字母按字缓存，几万个中文名不用每打一个字重算；说明一次查询是否只会在上次结果里 |
| 0323-D3 | `packages/api/workspace-files/src/excluded-paths.ts` | 排除规则认 *，能从逗号隔开的一行里读出来，主机和界面用同一套判断 |
| 0323-D3 | `packages/api/workspace-files/src/never-listed.ts` | 版本库目录和 .DS_Store 永远不搜，不算用户的规则 |
| 0323-D3 | `packages/api/workspace-files/src/index.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/src/kept-listings.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/src/listed-files.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/src/listing-news.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/src/search-listing.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/src/search.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/src/types.ts` | search 改成流：列的时候有命中就送，只列一遍、不排序；新加 searchListing，搜索框开着就留着清单，文件变了在后台重列 |
| 0323-D3 | `packages/api/workspace-files/tests/binary-rpc.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/changes.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/directory-scope.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/excluded-paths.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/harness.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/kept-listings.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/listing-news.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/scope.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/search-frames.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/search-harness.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/search-rg.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/tests/search.spec.ts` | 搜索流、清单保留与重列、哪些变化算数、排除规则的用例 |
| 0323-D3 | `packages/api/workspace-files/README.i18n.yaml` | 搜索改成流的说明和编译清单 |
| 0323-D3 | `packages/api/workspace-files/README.md` | 搜索改成流的说明和编译清单 |
| 0323-D3 | `packages/api/workspace-files/README.zh.md` | 搜索改成流的说明和编译清单 |
| 0323-D3 | `packages/api/workspace-files/tsconfig.host.json` | 搜索改成流的说明和编译清单 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/pane-search.ts` | 一个页签的搜索：保留清单、一批一批加进树里，批量按上次用时调 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/search-tree.ts` | 结果树能增能减，只重算变了的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/locales.ts` | 加“只搜了前 N 个文件”；通配符提示不再提 * |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/FindBar.tsx` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/face.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/index.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/search-rules.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/search-workspace.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/store.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/tree-selection.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/src/client/workspace-tree.ts` | 搜索结果按页加入；上方多出的行不挪动看着的那一行；行表按版本号跳过没变的文件夹 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/apply.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/face.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/mount.client.tsx` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/navigation.client.spec.tsx` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/search-fixture.client.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/search-rules.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/search-tree.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/store.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/tree-rows.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/tests/workspace-tree.client.spec.ts` | 结果分页、清单、增减和行表版本的用例 |
| 0323-D3 | `packages/client/ui-sidebar-files/README.i18n.yaml` | 搜索一节的说明 |
| 0323-D3 | `packages/client/ui-sidebar-files/README.md` | 搜索一节的说明 |
| 0323-D3 | `packages/client/ui-sidebar-files/README.zh.md` | 搜索一节的说明 |
| 0323-D3 | `packages/experimental/liveshare/src/endpoint-classification.ts` | searchListing 只给主人，分享会话被拒 |
| 0323-D3 | `packages/experimental/liveshare/tests/viewer-access-policy.spec.ts` | searchListing 只给主人，分享会话被拒 |
| 0323-D3 | `packages/client/ui-deliverables/tests/present-open.host.spec.ts` | 搜索配置多了几项，用例改用默认值 |
| 0323-D5 | `packages/fs/fs/README.i18n.yaml` | watchTree 的约定改成跟实际一致：系统会丢通知，调用方仍要隔一段时间重新看 |
| 0323-D5 | `packages/fs/fs/README.md` | watchTree 的约定改成跟实际一致：系统会丢通知，调用方仍要隔一段时间重新看 |
| 0323-D5 | `packages/fs/fs/README.zh.md` | watchTree 的约定改成跟实际一致：系统会丢通知，调用方仍要隔一段时间重新看 |
| 0323-D5 | `packages/fs/fs/src/index.ts` | watchTree 的约定改成跟实际一致：系统会丢通知，调用方仍要隔一段时间重新看 |
| 0323-D5 | `packages/fs/fs-local/README.i18n.yaml` | 本进程别的监听开始或结束后，告诉整树监听的观察方“都可能变了” |
| 0323-D5 | `packages/fs/fs-local/README.md` | 本进程别的监听开始或结束后，告诉整树监听的观察方“都可能变了” |
| 0323-D5 | `packages/fs/fs-local/README.zh.md` | 本进程别的监听开始或结束后，告诉整树监听的观察方“都可能变了” |
| 0323-D5 | `packages/fs/fs-local/src/directory-watch.ts` | 本进程别的监听开始或结束后，告诉整树监听的观察方“都可能变了” |
| 0323-D5 | `packages/fs/fs-local/src/index.ts` | 本进程别的监听开始或结束后，告诉整树监听的观察方“都可能变了” |
| 0323-D5 | `packages/fs/fs-local/tests/directory-watch.spec.ts` | 本进程别的监听开始或结束后，告诉整树监听的观察方“都可能变了” |
| 0323-D6 | `packages/util/text-search/README.i18n.yaml` | 每个名字记下能靠哪些字母找到（含拼音首字母），查询先按位比，绝大多数名字不用读 |
| 0323-D6 | `packages/util/text-search/README.md` | 每个名字记下能靠哪些字母找到（含拼音首字母），查询先按位比，绝大多数名字不用读 |
| 0323-D6 | `packages/util/text-search/README.zh.md` | 每个名字记下能靠哪些字母找到（含拼音首字母），查询先按位比，绝大多数名字不用读 |
| 0323-D6 | `packages/util/text-search/src/file-names.ts` | 每个名字记下能靠哪些字母找到（含拼音首字母），查询先按位比，绝大多数名字不用读 |
| 0323-D6 | `packages/util/text-search/src/pinyin.ts` | 每个名字记下能靠哪些字母找到（含拼音首字母），查询先按位比，绝大多数名字不用读 |
| 0323-D6 | `packages/util/text-search/tests/file-names.spec.ts` | 每个名字记下能靠哪些字母找到（含拼音首字母），查询先按位比，绝大多数名字不用读 |
| 0323-D7 | `packages/api/workspace-files/src/around.ts` | 从最合适的那条往前往后各取 100 条，第一页就是读者看着的那一屏 |
| 0323-D7 | `packages/api/workspace-files/src/listed-files.ts` | 清单带内容指纹和每个名字的字母位；编号从时钟起，后台重启后不会跟以前的重号 |
| 0323-D7 | `packages/api/workspace-files/src/kept-listings.ts` | 内容没变不换清单；有人用时 60 秒兜底重列；几份都合用取最新的；截断的不给多排除一些的搜索用 |
| 0323-D7 | `packages/api/workspace-files/src/listing-news.ts` | 文件没了就不再等它，再建能搜到；重列失败不记忽略；同名文件夹换掉算过期；空文件夹和链接不算 |
| 0323-D7 | `packages/api/workspace-files/src/index.ts` | 请求带树的次序，清单一帧带是否截断，兜底间隔的配置改名 recheckMs |
| 0323-D7 | `packages/api/workspace-files/src/search-listing.ts` | 请求带树的次序，清单一帧带是否截断，兜底间隔的配置改名 recheckMs |
| 0323-D7 | `packages/api/workspace-files/src/search.ts` | 请求带树的次序，清单一帧带是否截断，兜底间隔的配置改名 recheckMs |
| 0323-D7 | `packages/api/workspace-files/src/types.ts` | 请求带树的次序，清单一帧带是否截断，兜底间隔的配置改名 recheckMs |
| 0323-D7 | `packages/api/workspace-files/tests/around.spec.ts` | 审核的反例变成用例：建删再建、重列失败、换掉文件夹、截断的清单、内容没变、挑最新的、第一页对着整棵树比 |
| 0323-D7 | `packages/api/workspace-files/tests/harness.ts` | 审核的反例变成用例：建删再建、重列失败、换掉文件夹、截断的清单、内容没变、挑最新的、第一页对着整棵树比 |
| 0323-D7 | `packages/api/workspace-files/tests/kept-listings.spec.ts` | 审核的反例变成用例：建删再建、重列失败、换掉文件夹、截断的清单、内容没变、挑最新的、第一页对着整棵树比 |
| 0323-D7 | `packages/api/workspace-files/tests/listing-news.spec.ts` | 审核的反例变成用例：建删再建、重列失败、换掉文件夹、截断的清单、内容没变、挑最新的、第一页对着整棵树比 |
| 0323-D7 | `packages/api/workspace-files/tests/search-frames.spec.ts` | 审核的反例变成用例：建删再建、重列失败、换掉文件夹、截断的清单、内容没变、挑最新的、第一页对着整棵树比 |
| 0323-D7 | `packages/api/workspace-files/tests/search-rg.spec.ts` | 审核的反例变成用例：建删再建、重列失败、换掉文件夹、截断的清单、内容没变、挑最新的、第一页对着整棵树比 |
| 0323-D7 | `packages/api/workspace-files/README.i18n.yaml` | 新文件最迟多久能搜到、Linux 和 Windows 没验，写进说明 |
| 0323-D7 | `packages/api/workspace-files/README.md` | 新文件最迟多久能搜到、Linux 和 Windows 没验，写进说明 |
| 0323-D7 | `packages/api/workspace-files/README.zh.md` | 新文件最迟多久能搜到、Linux 和 Windows 没验，写进说明 |
| 0323-D7 | `packages/api/workspace-files/tsconfig.host.json` | 新文件最迟多久能搜到、Linux 和 Windows 没验，写进说明 |
| 0323-D8 | `packages/client/ui-sidebar-files/src/client/pane-search.ts` | 按清单是不是换了一份决定重搜，不比大小；截断的清单跟主机一样换；收和画分开，中间不歇 |
| 0323-D8 | `packages/client/ui-sidebar-files/src/client/search-tree.ts` | 排次序跟着收进来的那一段做；跟旧结果的差别边到边比 |
| 0323-D8 | `packages/client/ui-sidebar-files/src/client/tree-rows.ts` | 注释挪回它说的那一行 |
| 0323-D8 | `packages/client/ui-sidebar-files/tests/find-bar.client.spec.tsx` | 主机从别的清单答、后台重启、清单截断时只重搜一次的用例 |
| 0323-D8 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | 主机从别的清单答、后台重启、清单截断时只重搜一次的用例 |
| 0323-D8 | `packages/client/ui-sidebar-files/tests/search-fixture.client.ts` | 主机从别的清单答、后台重启、清单截断时只重搜一次的用例 |
| 0323-D8 | `packages/client/ui-sidebar-files/tests/search-tree.client.spec.ts` | 主机从别的清单答、后台重启、清单截断时只重搜一次的用例 |
| 0323-D8 | `packages/client/ui-sidebar-files/tests/search.client.spec.tsx` | 主机从别的清单答、后台重启、清单截断时只重搜一次的用例 |
| 0323-D10 | `packages/util/text-search/README.i18n.yaml` | 去掉“只认连续的字”那种找法：连着的字优先，再认拼音首字母和驼峰 |
| 0323-D10 | `packages/util/text-search/README.md` | 去掉“只认连续的字”那种找法：连着的字优先，再认拼音首字母和驼峰 |
| 0323-D10 | `packages/util/text-search/README.zh.md` | 去掉“只认连续的字”那种找法：连着的字优先，再认拼音首字母和驼峰 |
| 0323-D10 | `packages/util/text-search/src/file-names.ts` | 去掉“只认连续的字”那种找法：连着的字优先，再认拼音首字母和驼峰 |
| 0323-D10 | `packages/util/text-search/tests/file-names.spec.ts` | 去掉“只认连续的字”那种找法：连着的字优先，再认拼音首字母和驼峰 |
| 0323-D10 | `packages/api/workspace-files/README.i18n.yaml` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/README.md` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/README.zh.md` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/src/index.ts` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/src/never-listed.ts` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/src/search.ts` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/src/types.ts` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/tests/search-frames.spec.ts` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D10 | `packages/api/workspace-files/tests/search-rg.spec.ts` | 请求只说是不是按名字找；Thumbs.db 跟 .DS_Store 一样永远不搜 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FindBar.module.css` | 搜索条只剩放大镜、输入、清空；下面一行写几个结果，… 点开是“排除的文件”和齿轮，收起仍生效时带颜色 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FindBar.tsx` | 搜索条只剩放大镜、输入、清空；下面一行写几个结果，… 点开是“排除的文件”和齿轮，收起仍生效时带颜色 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/search-preferences.ts` | 偏好多一项手写的排除，按目录记住；规则面板只剩 DeepSeek 自己的“文件”页在用 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/search-rules.ts` | 偏好多一项手写的排除，按目录记住；规则面板只剩 DeepSeek 自己的“文件”页在用 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FileTree.tsx` | 搜索结果里不固定上级文件夹；去掉收起文件夹上的命中数 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FilesBody.module.css` | 第一行上边留 4 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/locales.ts` | 八种语言换成新的搜索条文案 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FileBrowser.tsx` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FileNavigator.tsx` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/FileTree.module.css` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/SearchSettings.tsx` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/face.ts` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/pane-search.ts` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/store.ts` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/src/client/tree-row-view.tsx` | 去掉在树里标出命中、连续匹配、从外面打开规则面板；排除规则不再管树里列什么 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/command-rows.client.spec.tsx` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/find-bar.client.spec.tsx` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/mount.client.tsx` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/search-preferences.client.spec.ts` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/search-rules.client.spec.ts` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/tests/store.client.spec.ts` | 跟着去掉的功能删用例，加排除、齿轮、清空的用例 |
| 0323-D11 | `packages/client/ui-sidebar-files/README.i18n.yaml` | finding 一项的说明 |
| 0323-D11 | `packages/client/ui-sidebar-files/README.md` | finding 一项的说明 |
| 0323-D11 | `packages/client/ui-sidebar-files/README.zh.md` | finding 一项的说明 |
| 0323-D13 | `packages/client/ui-sidebar-files/src/client/pane-search.ts` | 答搜索的不是自己跟的那份清单时，改跟答它的那份，那份变了才听得到 |
| 0323-D13 | `packages/client/ui-sidebar-files/tests/search-face.client.spec.ts` | 改跟以后不多搜；那份没了就回到原来的，也只多搜一次 |
| 0323-D14 | `packages/api/workspace-files/src/excluded-paths.ts` | ** 没单独占一段时当 *；一行里 / 开头的从搜索的文件夹算起 |
| 0323-D14 | `packages/api/workspace-files/src/search-listing.ts` | / 开头的规则原样交给 rg |
| 0323-D14 | `packages/api/workspace-files/src/types.ts` | 写明 / 开头和 ** 的意思 |
| 0323-D14 | `packages/api/workspace-files/tests/excluded-paths.spec.ts` | 每种写法都让真 rg 和自己那套各排一遍，结果要一样 |
| 0323-D14 | `packages/api/workspace-files/tests/search-rg.spec.ts` | 每种写法都让真 rg 和自己那套各排一遍，结果要一样 |
| 0323-D14 | `packages/api/workspace-files/README.i18n.yaml` | 搜索一节写明 /dist 和 ** |
| 0323-D14 | `packages/api/workspace-files/README.md` | 搜索一节写明 /dist 和 ** |
| 0323-D14 | `packages/api/workspace-files/README.zh.md` | 搜索一节写明 /dist 和 ** |
| 0323-D14 | `packages/client/ui-sidebar-files/src/client/FindBar.tsx` | 只写了逗号、没有规则时，… 不亮“有排除在生效” |
| 0323-D14 | `packages/client/ui-sidebar-files/tests/find-bar.client.spec.tsx` | 只有逗号时不亮 |
| 0327-D1 | `apps/cli/tests/profiles/sdk/parity-exceptions.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `apps/web/tests/expected/clickable-links-gallery/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/cordis-history/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/fork-mid-turn/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/github-ready-review/conversation-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/github-ready-review/conversation.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/markdown-cjk-strong/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/markdown-images/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/markdown-inline-code-links/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/math-rendering/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/read-aloud/reading.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/skill-user-invoke/ui-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/skill-user-invoke/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/stats-paged-history/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/steer-all/settled-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/expected/steer-all/settled.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `apps/web/tests/fixtures/workspace-new-session-folding/session.v3.jsonl` | 原来借用反馈快照当种子，搬成自己的 |
| 0327-D1 | `apps/web/tests/focus-rings.e2e.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `apps/web/tests/seeded-history.e2e.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `apps/web/tests/shipped-composition.e2e.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `apps/web/tests/workspace-new-session-folding.e2e.ts` | 原来借用反馈快照当种子，搬成自己的 |
| 0327-D1 | `docs/capability-seams.i18n.yaml` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `docs/capability-seams.md` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `docs/subsystems/feedback.i18n.yaml` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `docs/subsystems/feedback.md` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `docs/subsystems/feedback.zh.md` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/api/remotes/package.json` | 不再挂两个反馈远程接口和反馈界面包 |
| 0327-D1 | `packages/api/remotes/src/client/index.ts` | 不再挂两个反馈远程接口和反馈界面包 |
| 0327-D1 | `packages/api/remotes/tsconfig.client.json` | 不再挂两个反馈远程接口和反馈界面包 |
| 0327-D1 | `packages/bundle/base/cordis.patch.yml` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/bundle/base/package.json` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/bundle/web-app/README.i18n.yaml` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/bundle/web-app/README.md` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/bundle/web-app/README.zh.md` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/bundle/web-app/cordis.patch.yml` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/bundle/web-app/package.json` | 不再装反馈界面、消息反馈服务和命令 |
| 0327-D1 | `packages/client/README.i18n.yaml` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `packages/client/README.md` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `packages/client/README.zh.md` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `packages/client/ui-commands/src/client/locales.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/client/ui-commands/src/client/presentation.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/client/ui-commands/tests/service.client.spec.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/client/ui-conversation/tests/input-scenarios.client.spec.tsx` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/client/ui-conversation/tests/submit-machine.client.spec.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/experimental/client-ui-read-aloud/src/client/ReadAloud.module.css` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `packages/feedback/README.i18n.yaml` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/feedback/README.md` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/feedback/README.zh.md` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/feedback/command-feedback/README.i18n.yaml` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/README.md` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/README.zh.md` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/package.json` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/src/index.ts` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/tests/command-feedback.spec.ts` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/tests/loader-composition.spec.ts` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/command-feedback/tsconfig.json` | 去掉 /feedback 命令，只留事件声明和 SDK、遥测要用的记录服务 |
| 0327-D1 | `packages/feedback/message-feedback/README.i18n.yaml` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/feedback/message-feedback/README.md` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/feedback/message-feedback/README.zh.md` | 说明里去掉赞踩界面和命令 |
| 0327-D1 | `packages/identity/README.i18n.yaml` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/README.md` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/README.zh.md` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/anonymous-user-id/README.i18n.yaml` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/anonymous-user-id/README.md` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/anonymous-user-id/README.zh.md` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/anonymous-user-id/package.json` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/identity/anonymous-user-id/src/index.ts` | 反馈命令没了，匿名标识不再用于反馈确认 |
| 0327-D1 | `packages/interaction/commands/src/builtin.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/interaction/commands/tests/builtin.spec.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/sdk/server/tests/query-input.spec.ts` | 去掉 /feedback 的名字、文案和用例 |
| 0327-D1 | `packages/session-query/session-log-export/README.i18n.yaml` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/README.md` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/README.zh.md` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/package.json` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/src/client/index.ts` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/src/client/locales.ts` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/tests/client-apply.client.spec.tsx` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/session-query/session-log-export/tsconfig.client.json` | 对话右上菜单去掉「反馈」 |
| 0327-D1 | `packages/test-support/llm-replay/tests/session-format-corpus-inventory.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `scripts/gen-cordis-catalog.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `scripts/gen-doc-graphs.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `scripts/no-unknown-casts.baseline.json` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `scripts/session-snapshot-corpus.corpus.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `scripts/smoke-python-runtime.py` | 冒烟里直接装会话反馈服务，不再认 /feedback 的确认文字 |
| 0327-D1 | `scripts/snapshots/python-sdk-single-exe/advanced-ptc/result.json` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `scripts/snapshots/python-sdk-single-exe/advanced-ptc/session.v4.jsonl` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `scripts/snapshots/python-sdk-single-exe/advanced/result.json` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `scripts/snapshots/python-sdk-single-exe/advanced/session.v4.jsonl` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `scripts/verify-package-readme-model-experience.ts` | 去掉对反馈界面和 /feedback 的引用 |
| 0327-D1 | `snapshots/sdk/text-turn/cordis.yml` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `snapshots/sdk/text-turn/feedback-producer.mjs` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `snapshots/sdk/text-turn/notifications.expected.jsonl` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `snapshots/sdk/text-turn/session.v4.jsonl` | SDK 录像改用 sessionFeedback 服务，不再有 /feedback 命令事件 |
| 0327-D1 | `snapshots/web/changed-files-turn/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/chat-preset/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/collapse-timing/completion-restored.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/collapse-timing/completion.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/collapse-timing/input-pending.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/collapse-timing/next-input.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/collapse-timing/next-message.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/collapse-timing/verbose.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/cua-run-code/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/deepseek-messages-chat/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/default-workspace/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/file-upload-round/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/fresh-round-trip/ui-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/fresh-round-trip/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/goal-multi-turn-actions/ui-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/goal-multi-turn-actions/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/interrupted-turn/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/lifecycle-chrome/reloaded-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/lifecycle-chrome/reloaded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/live-interactions/cancel-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/live-interactions/cancel.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/live-interactions/continued.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/live-interactions/retry-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/live-interactions/retry.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/mention-path-presence/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/message-actions/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/minimal-compact/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/minimal-preset/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/minimal-read-image/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/official-subagent-bundle/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/optional-string-editor/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/plan-review/approved-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/plan-review/approved.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/present-svg/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/present/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/ptc-round-scoped/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/ptc-round/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/question-composer/answered-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/question-composer/answered.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/queue-actions/goal-stop.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/queue-actions/preserved-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/queue-actions/preserved.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/queued-image/delivered.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/rich-text-quotes/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/seeded-history/command-row.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/seeded-history/ui-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/seeded-history/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/skill-tool-row/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/steering/settled-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/steering/settled.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/subagent-conversation/sidebar-chat.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/subagent-conversation/ui-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/subagent-conversation/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/subagent-interrupt/image-queue.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/turn-tail-actions/completed.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/turn-tail-actions/focused.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/turn-tail-actions/settled.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/turn-tail-actions/usage-expanded.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/web-fetch-failure-row/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/web-search-round/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `snapshots/web/workflow-run/ui.expected.md` | 界面快照去掉赞、踩两个按钮 |
| 0327-D1 | `tsconfig.base.json` | 不再挂两个反馈远程接口和反馈界面包 |
| 0327-D1 | `tsconfig.client.json` | 不再挂两个反馈远程接口和反馈界面包 |
| 0327-D1 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 去掉四个已不在界面上的反馈远程接口的分级 |
| 0327-D31 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 嵌入对话的消息和输入区共用卡内宽度，滚动条两侧等宽 |
| 0327-D31 | `packages/client/ui-conversation/tests/end-reserve-styles.client.spec.ts` | 核对嵌入宽度与断点 |
| 0327-D32 | `packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx` | 工作区交给输入框时也由它提供问候语 |
| 0327-D32 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 空对话上方预留可收缩的四分之一高度 |
| 0327-D32 | `packages/client/ui-conversation/tests/composer-bar-view.client.spec.tsx` | 替换输入框不再出现第二份标题 |
| 0327-D33 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 嵌入时统一用内容列给出留白 |
| 0327-D33 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 允许嵌入对话去掉消息列表的额外缩进 |
| 0327-D34 | `packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css` | 在卡内计算一次列宽，嵌套的消息容器继承像素值 |
| 0327-D34 | `packages/client/ui-conversation/tests/end-reserve-styles.client.spec.ts` | 验证嵌入卡片使用已解析的列宽 |
| 0327-D35 | `packages/client/ui-permission-presets/src/client/locales.ts` | 中文权限项和确认框统一使用完全访问和 agent |
| 0327-D35 | `packages/client/ui-permission-presets/tests/browser-plugin.client.spec.ts` | 核对权限名称和确认框文案 |
| 0327-D36 | `packages/client/ui-permission-presets/tests/permission-presets-row.client.spec.tsx` | 以完全访问查找默认权限确认框 |
| 0327-D36 | `packages/client/ui-permission-presets/tests/permission-select.client.spec.tsx` | 核对会话批准方式和确认按钮的新名称 |
| 0328-H4 | `packages/client/ui-deliverables/src/changes.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/src/client/FileDiff.tsx` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/src/client/changes-diff.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/src/client/changes-sources.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/src/client/changes-summary.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/src/client/host-read-store.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/src/client/index.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/tests/changes-diff.client.spec.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-deliverables/tests/deliverables.client.spec.tsx` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-primitives/src/client/DiffBlock.tsx` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H4 | `packages/client/ui-primitives/src/client/index.ts` | 改动文件卡和审阅页能由别的来源给数据；没说行号的不显示行号 |
| 0328-H10 | `packages/client/ui-deliverables/src/changes.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/src/client/changes-diff.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/src/client/changes-sources.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/src/client/changes-summary.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/src/client/host-read-store.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/src/client/index.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/tests/changed-files-hover.client.spec.tsx` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H10 | `packages/client/ui-deliverables/tests/changes-diff.client.spec.ts` | 来源说改动不再作数时，改动清单和差异的缓存跟着清 |
| 0328-H12 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/src/client/chat/LongMessage.tsx` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/src/client/chat/MessageItem.module.css` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/src/client/chat/UserContent.tsx` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/src/client/locale.ts` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/tests/chat-branch-tails.client.spec.tsx` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-chat/tests/user-content.client.spec.tsx` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.module.css` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H12 | `packages/client/ui-theme/src/styles/gradient-shadow-text.css` | 很长的用户消息先收起；正文标题小一号、行内代码去边框、勾选清单去圆点；回到底部挪到列中间 |
| 0328-H13 | `packages/client/ui-chat/src/client/chat/LongMessage.tsx` | 对话里搜到收起的长消息里时，把它展开 |
| 0328-H13 | `packages/client/ui-chat/tests/user-content.client.spec.tsx` | 对话里搜到收起的长消息里时，把它展开 |
| 0328-H16 | `packages/client/ui-chat/src/client/chat/LongMessage.tsx` | 只长出两行以内的用户消息不收起 |
| 0328-H17 | `packages/client/ui-deliverables/src/client/ChangedFiles.module.css` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-H17 | `packages/client/ui-deliverables/src/client/ChangedFiles.tsx` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-H17 | `packages/client/ui-deliverables/src/client/Deliverables.tsx` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-H17 | `packages/client/ui-deliverables/src/client/index.ts` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-H17 | `packages/client/ui-deliverables/src/client/locales.ts` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-H17 | `packages/client/ui-deliverables/tests/changed-files-hover.client.spec.tsx` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-H17 | `packages/client/ui-deliverables/tests/deliverables.client.spec.tsx` | 改动文件点一行就在下面展开差异，右边的小按钮在文件卡里打开 |
| 0328-F1 | `apps/web/tests/code-preview.e2e.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `apps/web/tests/snapshots/streaming-fence-highlight/mid-stream.expected.md` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `apps/web/tests/source-preview.perf.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `apps/web/tests/streaming-fence-highlight.e2e.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/src/client/index.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.module.css` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/src/client/markdown/code-theme.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/src/client/markdown/highlight.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/code-block.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/code-theme.client.spec.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/diff-fence.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/code-fences.settled.txt` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/code-fences.streaming.txt` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/fence-trailing-blank-lines.settled.txt` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/fence-trailing-blank-lines.streaming.txt` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/go-highlighting.client.spec.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/go-highlighting.worker.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/perl-highlighting.client.spec.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/read-block.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-primitives/tests/streaming-code-block.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-sidebar-documentpreview/src/client/source/SourceBody.module.css` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-sidebar-documentpreview/src/client/source/editor.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-sidebar-documentpreview/tests/code-body.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-sidebar-documentpreview/tests/source-body.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-sidebar-documentpreview/tests/text-preview.client.spec.tsx` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-theme/README.md` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-theme/README.zh.md` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-theme/src/client/styles.ts` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F1 | `packages/client/ui-theme/src/styles/code.css` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F2 | `packages/client/locale/src/locales/de.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/en.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/es.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/fr.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/ja.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/pt.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/ru.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/locale/src/locales/zh.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-agent-preset/src/client/PresetGuideDialog.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-approval/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-chat/src/client/markdown-labels.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-chat/tests/fence-layers.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-chat/tests/fence-slot.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-chat/tests/reasoning-row.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-conversation/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-jobs/src/client/JobActivityViews.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-jobs/src/client/JobActivityViews.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-jobs/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plan/src/client/PlanPreview.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plugin-manager/src/client/BundleDetailSection.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plugin-manager/src/client/PluginManagerPage.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plugin-manager/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plugin-manager/tests/components.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-plugin-market/src/client/PluginDetailSection.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/README.md` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/README.zh.md` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/CodeFrame.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/CodeFrame.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/DetailDocument.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/DiffBlock.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/DiffBlock.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/ReadBlock.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/ReadBlock.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/SearchBlock.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/TerminalBlock.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/code-fold.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/index.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/markdown/diff-fence.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/markdown/diff-lines.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/markdown/diff-lines.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/code-card-controls.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/detail-document.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/diff-block.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/diff-fence.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/labels.client.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/read-block.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/terminal-block-styles.client.spec.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/terminal-block.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-sidebar-documentpreview/src/client/SummaryPreview.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-sidebar-documentpreview/src/client/code/CodeBody.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-sidebar-documentpreview/src/client/code/CodeBody.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-sidebar-documentpreview/src/client/markdown/MarkdownBody.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-sidebar-documentpreview/tests/markdown-body.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/components/QuestionToolRow.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/components/ToolDetails.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/components/ToolIo.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/components/ToolIo.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/components/ToolRow.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/components/ToolRow.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/models/diff-card-model.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/models/primitive-labels.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/models/read-card-model.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/models/terminal-card-model.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/toolviews/bash-sample.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/src/client/tool/toolviews/bash-sample.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/ask-question-row.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/diff-card.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/read-card.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/search-card.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/terminal-card.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/tool-row-styles.client.spec.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-tool/tests/tool-row.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-user-questions/src/client/QuestionComposer.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-cot-translation/src/client/TranslationBody.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-cot-translation/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-forge/src/client/ReviewThreads.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-forge/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-forge/src/client/review-page/ReviewDetail.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-stats/src/client/StatsTable.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/client-ui-stats/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/timeline/src/client/Markdown.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/experimental/timeline/src/client/locales.ts` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/extensions/ui-cordis/src/client/CordisDefineRow.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F3 | `packages/client/ui-primitives/src/client/TerminalBlock.module.css` | 外壳对稿子：行距、退出码、失败输出的红字、读文件里的粗细 |
| 0328-F3 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.module.css` | 外壳对稿子：行距、退出码、失败输出的红字、读文件里的粗细 |
| 0328-F3 | `packages/client/ui-primitives/src/client/markdown/diff-lines.module.css` | 外壳对稿子：行距、退出码、失败输出的红字、读文件里的粗细 |
| 0328-F3 | `packages/client/ui-primitives/src/client/markdown/highlight.ts` | 外壳对稿子：行距、退出码、失败输出的红字、读文件里的粗细 |
| 0328-F3 | `packages/client/ui-tool/src/client/tool/components/ToolIo.module.css` | 外壳对稿子：行距、退出码、失败输出的红字、读文件里的粗细 |
| 0328-F5 | `apps/web/tests/window-drag-coverage.e2e.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/de.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/en.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/es.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/fr.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/ja.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/pt.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/ru.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/locale/src/locales/zh.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-approval/src/client/ApprovalCard.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-chat/src/client/chat/AssistantMarkdown.module.css` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-chat/src/client/markdown-labels.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-plan/src/client/PlanPreview.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/icons/artwork.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/icons/index.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/index.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.module.css` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.module.css` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/TableChart.module.css` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/TableChart.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/plain-text.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/src/client/markdown/table-data.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-edge-cases.settled.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-edge-cases.streaming.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-header-only.settled.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-header-only.streaming.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-wide-and-blockquote.settled.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-wide-and-blockquote.streaming.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-with-alignment.settled.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/table-with-alignment.streaming.txt` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-primitives/tests/markdown-table.client.spec.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-sidebar-documentpreview/src/client/SummaryPreview.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-sidebar-documentpreview/src/client/markdown/MarkdownBody.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-theme/src/styles/code.css` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-tool/src/client/tool/models/primitive-labels.ts` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F5 | `packages/client/ui-user-questions/src/client/QuestionComposer.tsx` | 表格默认全封闭，能换成只有横线，数字能画成柱、线、饼 |
| 0328-F4 | `packages/client/locale/src/locales/de.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/en.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/es.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/fr.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/ja.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/pt.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/ru.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/locale/src/locales/zh.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-chat/src/client/apply.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-chat/src/client/contract/slots.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/CodeFrame.module.css` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/CodeFrame.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/ReadBlock.module.css` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/ReadBlock.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/code-fold.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/code-fragment.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/index.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.module.css` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/markdown/CodeLines.module.css` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/markdown/CodeLines.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/src/client/markdown/TableChart.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/code-card-controls.client.spec.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/code-fragment.client.spec.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/code-fences.settled.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/code-fences.streaming.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/fence-trailing-blank-lines.settled.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/fence-trailing-blank-lines.streaming.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/lists-tight-loose-nested.settled.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/lists-tight-loose-nested.streaming.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/math-edge-cases.streaming.txt` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/highlight-viewport.client.spec.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-primitives/tests/labels.client.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/code/CodeFragment.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/code/index.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/document/contract.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/document/registry.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/index.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/markdown/MarkdownBody.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/src/client/markdown/index.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/tests/apply.client.spec.ts` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-sidebar-documentpreview/tests/text-preview.client.spec.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-tool/src/client/tool/components/QuestionToolRow.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-tool/src/client/tool/components/ToolRow.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F4 | `packages/client/ui-tool/tests/chat-ptc-subcalls.client.spec.tsx` | 对话里的代码按文件编辑器的登记表选谁显示，没有合适的用普通文本 |
| 0328-F7 | `packages/client/ui-primitives/src/client/code-fold.tsx` | 看着写出来的长代码写完保持展开，旧对话里的才先收着 |
| 0328-F7 | `packages/client/ui-primitives/src/client/code-fragment.tsx` | 看着写出来的长代码写完保持展开，旧对话里的才先收着 |
| 0328-F7 | `packages/client/ui-primitives/tests/code-card-controls.client.spec.tsx` | 看着写出来的长代码写完保持展开，旧对话里的才先收着 |
| 0328-F7 | `packages/client/ui-primitives/tests/code-fragment.client.spec.tsx` | 看着写出来的长代码写完保持展开，旧对话里的才先收着 |
| 0328-F8 | `packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-chat/src/client/chat/ContextBody.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-chat/src/client/chat/UserContent.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-chat/src/client/markdown-labels.ts` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-chat/tests/user-content.client.spec.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/CodeFrame.module.css` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/CodeFrame.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/TerminalBlock.module.css` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/index.ts` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/src/client/markdown/JsonBlock.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/tests/markdown-test-components.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-primitives/tests/markdown.client.spec.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/src/client/contract/slots.ts` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/src/client/tool/command-actions.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/src/client/tool/toolviews/bash-sample.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/tests/coverage-tails.client.spec.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/tests/preparing-rows.client.spec.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/tests/terminal-card.client.spec.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F8 | `packages/client/ui-tool/tests/toolview-slot.client.spec.tsx` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0328-F9 | `packages/client/ui-primitives/README.md` | 共用外壳的说明跟上：看着写出来的保持展开，命令的操作按钮 |
| 0328-F9 | `packages/client/ui-primitives/README.zh.md` | 共用外壳的说明跟上：看着写出来的保持展开，命令的操作按钮 |
| 0328-F9 | `packages/client/ui-primitives/src/client/markdown/JsonBlock.tsx` | 共用外壳的说明跟上：看着写出来的保持展开，命令的操作按钮 |
| 0328-F10 | `packages/client/ui-primitives/src/client/markdown/JsonBlock.tsx` | 按带类型的检查规则改两处写法 |
| 0328-F10 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.tsx` | 按带类型的检查规则改两处写法 |
| 0328-F11 | `packages/client/ui-sidebar-documentpreview/tests/document-preview-license-bundle.client.spec.ts` | 成品包测试的替身补上取代码颜色的函数 |
| 0328-F12 | `packages/client/ui-primitives/src/client/code-fragment.tsx` | 在对话里搜到盖住的 Markdown 下半截时先展开 |
| 0328-F12 | `packages/client/ui-primitives/tests/code-fragment.client.spec.tsx` | 在对话里搜到盖住的 Markdown 下半截时先展开 |
| 0328-F13 | `packages/client/ui-primitives/src/client/code-fragment.tsx` | 搜到盖住的内容时按平常的更新展开，去掉同步刷新 |
| 0328-F13 | `packages/client/ui-primitives/tests/code-fragment.client.spec.tsx` | 搜到盖住的内容时按平常的更新展开，去掉同步刷新 |
| 0328-F14 | `packages/experimental/timeline/tests/panel.client.spec.tsx` | 时间线测试的替身用真的界面件打底，词条带上共用的 |
| 0328-H20 | `packages/client/ui-deliverables/src/client/ChangedFiles.module.css` | 改动文件卡的样式选择器照规矩写 |
| 0328-F15 | `packages/client/ui-primitives/src/client/TerminalBlock.module.css` | 窄卡里命令单独占一行，不再被目录和按钮挤成一行一个字 |
| 0329-K2 | `apps/desktop-host/package.json` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `apps/desktop/scripts/prepare-package-set.ts` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `scripts/verify-package-readme-model-experience.ts` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `tsconfig.base.json` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `tsconfig.client.json` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-H2 | `packages/client/ui-primitives/src/client/CodeFrame.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/DiffBlock.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/code-fold.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/code-fragment.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/folded-find.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/index.ts` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H2 | `packages/client/ui-primitives/tests/folded-find.client.spec.tsx` | 查找时，收起的代码、终端、差异里有这几个字的，把藏着的部分放上页面，走到时展开 |
| 0329-H4 | `packages/client/ui-chat/src/client/chat/LongMessage.tsx` | 长消息收起时按钮留在原处；画布缩放时位置也算对 |
| 0329-H4 | `packages/client/ui-chat/tests/user-content.client.spec.tsx` | 长消息收起时按钮留在原处；画布缩放时位置也算对 |
| 0329-H4 | `packages/client/ui-primitives/src/client/code-fold.tsx` | 长消息收起时按钮留在原处；画布缩放时位置也算对 |
| 0329-H5 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 窄卡里对话在“回到底部”上方淡出，按钮不压正文 |
| 0329-H7 | `packages/client/ui-primitives/tests/folded-find.client.spec.tsx` | 换顺序和折叠查找照检查改写法 |
| 0329-H6 | `apps/web/tests/changed-files-turn.e2e.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `apps/web/tests/present-svg.e2e.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/README.i18n.yaml` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/README.md` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/README.zh.md` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/package.json` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/changes.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/ChangedFiles.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/Deliverables.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/FileDiff.module.css` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/FileDiff.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/file-actions.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/index.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/locales.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/present-open.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/present-open.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/changes-routes.host.spec.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/deliverables.client.spec.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/file-actions.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/file-diff.client.spec.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/present-open.client.spec.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tsconfig.client.json` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-open-in-app/README.i18n.yaml` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-open-in-app/README.md` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-open-in-app/README.zh.md` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-open-in-app/src/client/index.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-open-in-app/tests/browser-plugin.client.spec.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `scripts/no-nested-ternary.baseline.json` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `scripts/typed-errors.baseline.json` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H9 | `packages/client/ui-chat/src/client/chat/ChatView.module.css` | 窄卡里回到底部贴近输入框，淡出连按钮不超过 40 像素 |
| 0329-H11 | `packages/client/ui-primitives/src/client/CodeFrame.tsx` | 收起的终端和 JSON 按显示出来的字查找，不按带颜色码的原文 |
| 0329-H11 | `packages/client/ui-primitives/src/client/TerminalBlock.tsx` | 收起的终端和 JSON 按显示出来的字查找，不按带颜色码的原文 |
| 0329-H11 | `packages/client/ui-primitives/src/client/markdown/CodeBlock.tsx` | 收起的终端和 JSON 按显示出来的字查找，不按带颜色码的原文 |
| 0329-H11 | `packages/client/ui-primitives/tests/folded-find.client.spec.tsx` | 收起的终端和 JSON 按显示出来的字查找，不按带颜色码的原文 |
| 0329-H13 | `packages/client/ui-deliverables/tests/file-diff.client.spec.tsx` | 差异各种状态的用例写明类型 |
| 0329-F1 | `packages/client/ui-theme/src/styles/code.css` | 代码不连字：对话的代码外壳和文件编辑器共用一条规则 |
| 1223-odds-D1 | `packages/client/ui-theme/src/styles/code.css` | 对话正文的行内代码也关闭连字 |
| 1223-odds-D4 | `packages/client/ui-reference/src/client/chat-targets.ts` | 允许拖放指定接收目标，菜单仍按对话列出候选 |
| 1223-odds-D3 | `packages/subprocess/subprocess-local/src/shell-activity.ts` | Bash vi 命令模式识别括号粘贴，Esc 后拖入路径仍按文本输入 |
| 1223-odds-D2 | `packages/api/terminal-controller/src/client/index.ts` | 输入流还有按键未确认时不让路径抢先写入 |
| 1223-odds-D2 | `packages/api/terminal-controller/src/client/model.ts` | 输入流还有按键未确认时不让路径抢先写入 |
| 1223-odds-D2 | `packages/api/terminal-controller/tests/start.client.spec.ts` | 输入流还有按键未确认时不让路径抢先写入 |
| 0329-F2 | `packages/client/ui-primitives/src/client/markdown/TableChart.tsx` | 图表：行多时名字隔着写、太多行不给柱状图，小数写全，同名行分开 |
| 0329-F2 | `packages/client/ui-primitives/src/client/markdown/table-data.ts` | 图表：行多时名字隔着写、太多行不给柱状图，小数写全，同名行分开 |
| 0329-F2 | `packages/client/ui-primitives/tests/markdown-table.client.spec.tsx` | 图表：行多时名字隔着写、太多行不给柱状图，小数写全，同名行分开 |
| 0329-F3 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.module.css` | 横着滚的宽表格，往下滚时表头停在顶上 |
| 0329-F3 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.tsx` | 横着滚的宽表格，往下滚时表头停在顶上 |
| 0329-F3 | `packages/client/ui-primitives/tests/markdown-table.client.spec.tsx` | 横着滚的宽表格，往下滚时表头停在顶上 |
| 0329-F4 | `packages/client/ui-chat/README.md` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/README.zh.md` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/chat-settings.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/client/apply.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/client/contract/slots.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/client/locale.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/client/quote-viewers.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/client/settings/QuoteViewerRows.tsx` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/src/index.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/tests/chat-apply.client.spec.tsx` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/tests/config.host.spec.ts` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F4 | `packages/client/ui-chat/tests/quote-viewers.client.spec.tsx` | 设置里选对话里的代码、Markdown、JSON 用谁显示 |
| 0329-F6 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.module.css` | 打包后宽表格的表头也停得住；很大的数写全 |
| 0329-F6 | `packages/client/ui-primitives/src/client/markdown/TableChart.tsx` | 打包后宽表格的表头也停得住；很大的数写全 |
| 0329-F6 | `packages/client/ui-primitives/tests/markdown-table-styles.client.spec.ts` | 打包后宽表格的表头也停得住；很大的数写全 |
| 0329-F6 | `packages/client/ui-primitives/tests/markdown-table.client.spec.tsx` | 打包后宽表格的表头也停得住；很大的数写全 |
| 0329-F7 | `packages/client/ui-chat/tests/quote-viewers.client.spec.tsx` | 选用谁显示的用例照规矩写类型 |
| 0329-M1 | `tsconfig.client.json` | 浏览器卡的三个主进程文件列进客户端项目 |
| 0329-M1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 用例跟上：继承历史的节点要给插槽 |
| 0329-M1 | `packages/client/ui-chat/tests/reasoning-content.client.spec.tsx` | 用例跟上代码外壳的全部文字 |
| 0329-M1 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 等批准的替身写明类型 |
| 0329-M1 | `packages/client/ui-plan/tests/plan-preview.client.spec.tsx` | 资源替身给全字段 |
| 0329-M1 | `packages/client/ui-reference/tests/context-menu.client.spec.ts` | 来源对话可以没有（0328-T3） |
| 0329-M1 | `packages/client/ui-sidebar-files/tests/directory-node.client.spec.ts` | 失败的列目录用真的远程错误 |
| 0329-M1 | `packages/experimental/client-ui-forge/tests/review-activity.client.spec.tsx` | 用例跟上代码外壳的全部文字 |
| 0329-M1 | `packages/experimental/timeline/tests/panel.client.spec.tsx` | 翻译替身的参数类型跟上 |
| 0329-M1 | `packages/test-support/client-runtime/tests/assembly-test-client.client.spec.ts` | 先拿掉默认字体集再验补上和撤掉（0313-D344 起就挂着） |
| 0329-M2 | `packages/client/ui-chat/package.json` | 鲸鱼图删掉后不再有包内图片，去掉 assets 出口 |
| 0329-M2 | `packages/client/ui-conversation/README.md` | 接口说明跟源码一致 |
| 0329-M2 | `packages/client/ui-conversation/README.zh.md` | 接口说明跟源码一致 |
| 0329-M2 | `packages/client/ui-deliverables/src/client/file-actions.ts` | 两个插槽共用的参数单独成类型，不再从插槽表里取 |
| 0329-M2 | `packages/client/ui-primitives/README.i18n.yaml` | 核过两边内容一致，重记配对 |
| 0329-M2 | `packages/client/ui-theme/README.i18n.yaml` | 核过两边内容一致，重记配对 |
| 0329-M2 | `packages/client/ui-primitives/tests/literal-links.client.spec.tsx` | 示例命令换成 eslint，不再被当成启动编译器 |
| 0329-M2 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 重新生成：文件动作 |
| 0329-M2 | `scripts/product-package-policy.ts` | 两个反馈包声明为可选：只给加了它们的 Python SDK 组合用 |
| 0329-M2 | `tsconfig.base.json` | 画布的复数规则对到源码 |
| 0330-D1 | `packages/client/shortcuts/README.md` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/README.zh.md` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/src/client/dom.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/src/client/index.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/src/client/registry.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/src/client/types.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/tests/dom.client.spec.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/tests/fixed-input.client.spec.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D1 | `packages/client/shortcuts/tests/registry.client.spec.ts` | 弹窗打开时自己的键先于应用的命令（registerModalKeys） |
| 0330-D2 | `AGENTS.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `apps/cli/tests/profiles/sdk/parity-exceptions.ts` | 用例跟上旧选择器的删除 |
| 0330-D2 | `apps/cli/tests/web-agent-presets.e2e.ts` | 用例跟上旧选择器的删除 |
| 0330-D2 | `apps/desktop-host/package.json` | 说明不再提旧的目录选择器 |
| 0330-D2 | `apps/desktop/README.md` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/desktop/scripts/prepare-package-set.ts` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/desktop/src/ipc.ts` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/desktop/src/main.ts` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/desktop/src/preload-app.ts` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/desktop/tests/main-startup.spec.ts` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/desktop/tests/preload-app.spec.ts` | 桌面版不再弹系统选择框 |
| 0330-D2 | `apps/web/tests/caption-overlays.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/client-plugin-live.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/client-style-scope.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/connection-recovery.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/cua-optin.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/default-workspace.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/device-pairing.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/devtools-frontend.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/dingtalk-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/document-preview.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/entry-customization.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/exec-host-directory-browser.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/feishu-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/inspector-late-enable.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/inspector-panels.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/inspector-source-build.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/layout-bottom.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/layout-widths.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/linear-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/mention-path-presence.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/notion-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/official-subagent-bundle.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/pairing-completion.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/pairing-recovery.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/plugin-config.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/plugin-manager.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/plugin-market-toolbar.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/preview-boot.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/remote-connection-fixture.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/scaffold.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/server-restart.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/session-inspector.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/session-reading.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/settings-appearance.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/settings-chrome.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/shared-inspector.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/shortcuts-workspace.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/sidebar-alignment.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/sidebar-drawer.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/sidebar-fullscreen.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/smoke-real.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/standalone-string-editor.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/support.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/tencent-docs-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/tencent-meeting-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/web-search-round.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/wecom-connection.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/workspace-management.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `apps/web/tests/worktree-opt-in.e2e.ts` | 用例改用新选择器，去掉钉选择器的配置 |
| 0330-D2 | `docs/capability-seams.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `docs/subsystems/workspace.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `docs/subsystems/workspace.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/api/workspace-controller/README.md` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/api/workspace-controller/README.zh.md` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/api/workspace-controller/package.json` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/api/workspace-controller/src/index.ts` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/api/workspace-controller/src/types.ts` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/api/workspace-controller/tsconfig.client.json` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/api/workspace-controller/tsconfig.host.json` | 去掉目录选择的后台接口 |
| 0330-D2 | `packages/bundle/web-app/cordis.patch.yml` | 不再装旧的目录选择器 |
| 0330-D2 | `packages/bundle/web-app/package.json` | 不再装旧的目录选择器 |
| 0330-D2 | `packages/client/README.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/client/README.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/client/connection/tests/http-bridge.host.spec.ts` | 示例接口换一个还在的 |
| 0330-D2 | `packages/client/ui-sidebar/README.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/client/ui-sidebar/README.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/client/ui-workspace/README.md` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/README.zh.md` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/package.json` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/src/client/WorkspacePicker.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/src/client/contract/slots.ts` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/src/client/index.ts` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/src/client/locales.ts` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/src/client/navigation.ts` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/access-assembly.client.spec.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/apply.client.spec.ts` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/host-home-staleness.client.spec.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/rename-assembly.client.spec.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/workspace-picker-factory.client.spec.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/workspace-picker.client.spec.tsx` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tests/workspaces-service.client.spec.ts` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/client/ui-workspace/tsconfig.client.json` | 选工作区文件夹改走 ctx.filePicker，去掉 directory.browser 插槽和 pickDirectory |
| 0330-D2 | `packages/experimental/client-ui-exec-host/README.md` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/README.zh.md` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/package.json` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/src/client/ExecHostOption.module.css` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/src/client/ExecHostOption.tsx` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/src/client/HostPathDialog.tsx` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/src/client/locales.ts` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/tests/option.client.spec.tsx` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-exec-host/tsconfig.client.json` | 远程主机的目录改成手写路径，不再借用目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-im-connector/README.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/experimental/client-ui-im-connector/README.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/experimental/liveshare/src/endpoint-classification.ts` | 去掉旧目录选择的远程接口 |
| 0330-D2 | `packages/experimental/liveshare/src/host/shareable-catalog.ts` | 去掉旧目录选择的远程接口 |
| 0330-D2 | `packages/experimental/liveshare/tests/viewer-access-policy.spec.ts` | 去掉旧目录选择的远程接口 |
| 0330-D2 | `packages/experimental/liveshare/tests/viewer-fixture.client.ts` | 去掉旧目录选择的远程接口 |
| 0330-D2 | `packages/host/README.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/host/README.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/sandbox/sandbox-windows-acl/tsdown.config.ts` | 注释不再提旧选择器 |
| 0330-D2 | `packages/util/launch-environment/README.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/util/launch-environment/README.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/util/native-command/README.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `packages/util/native-command/README.zh.md` | 说明不再提旧的目录选择器 |
| 0330-D2 | `scripts/client-bundle-purity.spec.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/gen-cordis-catalog.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/gen-doc-graphs.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/no-unknown-casts.baseline.json` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/package-dependency-policy.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/plugin-entry-existing-exports.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/run-gates.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/typed-errors.baseline.json` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/verify-cordis-config.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/verify-package-readme-model-experience.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/verify-product-use.spec.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `scripts/verify-product-use.ts` | 检查脚本去掉旧选择器的登记 |
| 0330-D2 | `tsconfig.base.json` | 去掉旧选择器、加上 @openatelier/file-picker 的源码路径 |
| 0330-D2 | `tsconfig.client.json` | 去掉旧选择器、加上 @openatelier/file-picker 的源码路径 |
| 0330-D2 | `tsconfig.host.json` | 去掉旧选择器、加上 @openatelier/file-picker 的源码路径 |
| 0330-D2 | `vendor/README.md` | 说明不再提旧的目录选择器 |
| 0330-D3 | `apps/desktop/README.i18n.yaml` | 说明里去掉系统文件夹对话框，中英重新配对 |
| 0330-D3 | `apps/desktop/README.md` | 说明里去掉系统文件夹对话框，中英重新配对 |
| 0330-D3 | `apps/desktop/README.zh.md` | 说明里去掉系统文件夹对话框，中英重新配对 |
| 0330-D3 | `apps/web/tests/file-upload-round.e2e.ts` | 没有选择器的组合里，附件改用粘贴加进来 |
| 0330-D3 | `apps/web/tests/hover-input.e2e.ts` | 没有选择器的组合里，附件改用粘贴加进来 |
| 0330-D3 | `apps/web/tests/support.ts` | 没有选择器的组合里，附件改用粘贴加进来 |
| 0330-D3 | `docs/capability-seams.i18n.yaml` | 去掉目录选择，补上 filePlaces |
| 0330-D3 | `docs/capability-seams.md` | 去掉目录选择，补上 filePlaces |
| 0330-D3 | `docs/capability-seams.zh.md` | 去掉目录选择，补上 filePlaces |
| 0330-D3 | `docs/subsystems/workspace.md` | 重新生成：filePlaces.fileTarget |
| 0330-D3 | `docs/subsystems/workspace.zh.md` | 重新生成：filePlaces.fileTarget |
| 0330-D3 | `packages/api/workspace-controller/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/client/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/client/shortcuts/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/client/ui-conversation/README.i18n.yaml` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/README.md` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/README.zh.md` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/package.json` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/apply.ts` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/contract/slots.ts` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/input/editor/view-binding.ts` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/locales.ts` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/service.ts` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/src/client/skeleton/InputBarView.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/tests/apply-inject.client.spec.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/tests/input-matrix.client.spec.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/tests/input-scenarios.client.spec.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-conversation/tsconfig.client.json` | 选附件改走 ctx.filePicker：图片由后台读，其它文件按路径引用；去掉系统文件输入框 |
| 0330-D3 | `packages/client/ui-sidebar/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/client/ui-workspace/README.i18n.yaml` | 说明和用例跟上选择器的回答 |
| 0330-D3 | `packages/client/ui-workspace/README.md` | 说明和用例跟上选择器的回答 |
| 0330-D3 | `packages/client/ui-workspace/tests/apply.client.spec.ts` | 说明和用例跟上选择器的回答 |
| 0330-D3 | `packages/client/ui-workspace/tests/workspace-picker-factory.client.spec.tsx` | 说明和用例跟上选择器的回答 |
| 0330-D3 | `packages/experimental/client-ui-exec-host/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/experimental/client-ui-im-connector/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 重新生成：工作区服务不再有选目录的三个方法 |
| 0330-D3 | `packages/extensions/cordis-client-runner/tests/api-catalog.client.spec.ts` | 工作区服务不再有选目录的三个方法 |
| 0330-D3 | `packages/host/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/util/launch-environment/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `packages/util/native-command/README.i18n.yaml` | 核过中英两边内容一致，重记配对 |
| 0330-D3 | `scripts/gen-cordis-catalog.ts` | 登记 FileTarget 的说明在哪，补 filePlaces 的用途 |
| 0330-D3 | `scripts/gen-cordis-inspect-catalog.ts` | 工作区服务不再有选目录的三个方法 |
| 0330-D3 | `scripts/gen-doc-graphs.ts` | 登记 FileTarget 的说明在哪，补 filePlaces 的用途 |
| 0330-D4 | `packages/client/ui-conversation/src/client/skeleton/InputBar.tsx` | 选完附件或取消后键盘回到输入框；用例的替身补全字段 |
| 0330-D4 | `packages/client/ui-conversation/tests/composer-history.client.spec.ts` | 选完附件或取消后键盘回到输入框；用例的替身补全字段 |
| 0330-D4 | `packages/client/ui-conversation/tests/input-bar.client.spec.tsx` | 选完附件或取消后键盘回到输入框；用例的替身补全字段 |
| 0330-D5 | `packages/client/shortcuts/src/client/registry.ts` | 重复登记弹窗按键的错误写明为什么是普通错误 |
| 0330-D5 | `packages/client/ui-theme/tests/menu-surfaces.client.spec.ts` | 文件选择器里的列表是弹窗的内容，不是浮层菜单 |
| 0330-D5 | `packages/experimental/client-ui-exec-host/src/client/ExecHostOption.tsx` | 普通错误写明原因，换掉过时的事件类型 |
| 0330-D5 | `packages/experimental/client-ui-exec-host/src/client/HostPathDialog.tsx` | 普通错误写明原因，换掉过时的事件类型 |
| 0330-D5 | `scripts/typed-errors.baseline.json` | 去掉不再有的旧登记 |
| 0330-D6 | `packages/experimental/liveshare/package.json` | 分享页的测试名单补上文件编辑器插件，对话里的代码由它登记的显示插件上色 |
| 0330-D6 | `packages/experimental/liveshare/tests/viewer-page-roster.client.ts` | 分享页的测试名单补上文件编辑器插件，对话里的代码由它登记的显示插件上色 |
| 0330-D7 | `packages/client/ui-conversation/src/client/input/facade.ts` | 说明和注释不再提已删的系统选择框和目录浏览器 |
| 0330-D7 | `packages/client/ui-workspace/README.md` | 说明和注释不再提已删的系统选择框和目录浏览器 |
| 0330-D7 | `packages/client/ui-workspace/README.zh.md` | 说明和注释不再提已删的系统选择框和目录浏览器 |
| 0330-D7 | `packages/client/ui-workspace/README.i18n.yaml` | 说明和注释不再提已删的系统选择框和目录浏览器 |
| 0330-D7 | `packages/experimental/client-ui-exec-host/docs/DETAIL.md` | 说明和注释不再提已删的系统选择框和目录浏览器 |
| 0330-D7 | `packages/experimental/client-ui-exec-host/docs/DETAIL.zh.md` | 说明和注释不再提已删的系统选择框和目录浏览器 |

| 0329-K5 | `packages/client/ui-chat/src/client/index.ts` | 导出回复序号供围栏扩展识别所属消息 |
| 0329-K5 | `packages/client/ui-chat/src/client/chat/AssistantNodeView.tsx` | 为回复中的扩展提供消息序号 |
| 1225-inline-D1 | `packages/client/ui-primitives/src/client/markdown/MarkdownTable.module.css` | 表格里不折行的格不理会这些断点 |
| 1225-inline-D1 | `packages/client/ui-primitives/src/client/markdown/MarkdownText.module.css` | 行内代码是一整块，放得下就不断；放不下才在 / . - 后面断。文件链接的宽度算上两侧透明边，命令里文件两边的空格不再丢 |
| 1225-inline-D1 | `packages/client/ui-primitives/src/client/markdown/render.tsx` | 行内代码是一整块，放得下就不断；放不下才在 / . - 后面断。文件链接的宽度算上两侧透明边，命令里文件两边的空格不再丢 |
| 1225-inline-D1 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/cjk-strong-and-inline-code-url.settled.txt` | 重录：行内代码里的网址多了 `<wbr>`，文字没变 |
| 1225-inline-D1 | `packages/client/ui-primitives/tests/fixtures/markdown-dom/cjk-strong-and-inline-code-url.streaming.txt` | 重录：行内代码里的网址多了 `<wbr>`，文字没变 |
| 1225-inline-D1 | `packages/client/ui-primitives/tests/markdown-file-links.client.spec.tsx` | 断点落在哪、复制出来的文字不变 |
| 1225-inline-D1 | `packages/client/ui-chat/tests/reasoning-content.client.spec.tsx` | 长行默认不折（1224-appearance-D1 定的），两块各切各的用例跟上 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/src/client/index.ts` | “@”菜单只列文件和文件夹，不再问 Host 有哪些会话 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/src/client/locales.ts` | 去掉会话候选用的文案 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/locale/zh.json` | 插件介绍改准 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/tests/browser-plugin.client.spec.ts` | 去掉会话候选的用例 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/README.md` | “@”菜单只列文件和文件夹 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/README.zh.md` | “@”菜单只列文件和文件夹 |
| 1225-drop-deepseek-D3 | `packages/client/ui-reference/README.i18n.yaml` | 中英配对记录 |
| 1226-tools-D1 | `packages/api/session-controller/src/client/sessions/manager.ts` | 来源给的行是整份：子 agent 变成独立对话后，列表里跟着不再有上级 |
| 1226-tools-D1 | `packages/api/session-controller/tests/session-sources.client.spec.ts` | 核对来源的一行能离开上级、换上级 |
| 1227-outline-D1 | `packages/client/ui-chat/src/client/apply.ts` | 登记会话导航插槽，现有侧栏插槽无法替换左侧刻度 |
| 1227-outline-D1 | `packages/client/ui-chat/src/client/contract/slots.ts` | 传给导航插件已载入的轮次、定位动作和默认刻度渲染器 |
| 1227-outline-D1 | `packages/client/ui-chat/src/client/chat/ChatView.tsx` | 投影只接受日志序号，外部历史源需要自己读取原生位置和决定长列表的显示方式，未接管时仍用原刻度 |

| 1227-outline-D2 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 无插件接管导航时，测试窗口也要渲染原有刻度 |
## 删除

| 变更号 | 路径 | 用途 |
|---|---|---|
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/AppearanceRow.module.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/AppearanceRow.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/FontFamilyRow.module.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/FontFamilyRow.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/FontSettingsGroup.module.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/FontSettingsGroup.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/FontSizeRow.module.css` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/FontSizeRow.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/locales.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/src/client/settings-store.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/appearance-row.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/font-family-row.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/font-settings-group.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/font-size-row.client.spec.tsx` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 1224-appearance-D2 | `packages/client/ui-theme/tests/settings-store.client.spec.ts` | 外观设置加界面字号、代码主题、行号、换行；组件能登记自己跟随哪些项、单独设和恢复跟随；旧的字体行和终端字体字号删掉 |
| 0328-E2 | `apps/web/tests/expected/goal-bar/active.expected.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `apps/web/tests/expected/goal-bar/blocked.expected.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `apps/web/tests/expected/goal-bar/inactive.expected.md` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `apps/web/tests/goal-bar.e2e.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `apps/web/tests/goal-bar.overlay.yml` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-conversation/src/client/skeleton/TodoPanel.module.css` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-conversation/tests/todo-panel.client.spec.tsx` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/GoalBar.module.css` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/GoalBar.tsx` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/src/client/slots.ts` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E2 | `packages/client/ui-goal/tests/goalbar.client.spec.tsx` | 待办和目标不再各占输入框上方一整条，改由应用的胶囊画；目标的状态和操作由 uiGoal 服务给出；工具行组件对外开放 |
| 0328-E1 | `packages/client/ui-chat/src/client/assets/running-whale@2x.png` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/src/client/chat/RunningWhaleTail.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0328-E1 | `packages/client/ui-chat/tests/running-whale-tail.client.spec.tsx` | 正在跑的那一行、以子 agent 为主的分组和子 agent 各行画所用 CLI 的标；“深度求索中”改“工作中”；中文统一写 agent、待办 |
| 0307-C1 | `.github/` | 上游 GitHub 自动化与仓库配置 |
| 0307-C1 | `.gitlab-ci.yml` | 上游 GitLab 流水线 |
| 0307-C1 | `apps/desktop-publisher/tests/workflow.spec.ts` | 上游桌面发布工作流测试 |
| 0307-C1 | `scripts/ci-compatible-selfhosted.spec.ts` | 上游兼容性工作流测试 |
| 0307-C1 | `scripts/desktop-archive-workflow-test.ts` | 上游打包工作流共用断言 |
| 0307-C1 | `scripts/desktop-package-forms.spec.ts` | 上游打包表单测试 |
| 0307-C1 | `scripts/desktop-package-source.spec.ts` | 上游打包工作流源码选择测试 |
| 0307-C1 | `scripts/desktop-publish-workflow.spec.ts` | 上游桌面发布工作流测试 |
| 0307-C1 | `scripts/linux-package-workflow.spec.ts` | 上游 Linux 打包工作流测试 |
| 0307-C1 | `scripts/macos-package-workflow.spec.ts` | 上游 macOS 打包工作流测试 |
| 0307-C1 | `scripts/preview-workflow.spec.ts` | 上游预览工作流测试 |
| 0307-C1 | `scripts/tests/ci-master-platforms.spec.ts` | 上游主分支平台调度测试 |
| 0307-C1 | `scripts/tests/ci-release-selfhosted.spec.ts` | 上游自托管发布工作流测试 |
| 0307-C1 | `scripts/windows-package-workflow.spec.ts` | 上游 Windows 打包工作流测试 |
| 0313-D154 | `packages/client/web/src/boot-page.ts` | HARNESS 启动页，换成产品画的启动屏（G8，S16 二） |
| 0313-D154 | `packages/client/web/src/boot-page.module.css` | 同上 |
| 0313-D154 | `packages/client/web/tests/boot-page.client.spec.ts` | 同上 |
| 0313-D263 | `apps/desktop/tests/expected/fatal-address-in-use-en.txt` | 端口被占对话框的快照（那一支已删） |
| 0313-D263 | `apps/desktop/tests/expected/fatal-address-in-use-zh-CN.txt` | 端口被占对话框的快照（那一支已删） |
| 0315-D702 | `packages/client/ui-conversation/src/client/stop-sequence.ts` | 连按两下 Esc 的序列，改成按一下就停后不再需要 |
| 0315-D702 | `packages/client/ui-conversation/tests/stop-sequence.client.spec.ts` | 连按两下 Esc 序列的用例 |
| 0315-D702 | `packages/client/shortcuts/src/types.ts` | 只装 stopSequenceMs 的配置类型 |
| 0327-D1 | `packages/client/ui-message-feedback/` | 每轮回答底下的赞、踩按钮和反馈弹窗（主人 12-22 要求删） |
| 0327-D1 | `snapshots/web/feedback-command/` | 赞踩和 /feedback 的快照 |
| 0327-D1 | `snapshots/web/feedback-release/` | 赞踩和 /feedback 的快照 |
| 0327-D1 | `snapshots/web/message-feedback-protocol/` | 赞踩和 /feedback 的快照 |
| 0327-D1 | `apps/web/tests/feedback-command.e2e.ts` | 赞踩和 /feedback 的用例、快照 |
| 0327-D1 | `apps/web/tests/feedback-release.e2e.ts` | 赞踩和 /feedback 的用例、快照 |
| 0327-D1 | `apps/web/tests/message-feedback-protocol.snapshot.ts` | 赞踩和 /feedback 的用例、快照 |
| 0327-D1 | `apps/web/tests/message-feedback.e2e.ts` | 赞踩和 /feedback 的用例、快照 |
| 0327-D1 | `snapshots/web/seeded-history/feedback-row.expected.md` | 赞踩和 /feedback 的用例、快照 |
| 0328-F1 | `packages/client/ui-theme/src/styles/shiki.css` | 代码颜色只有一份：完整的 One Dark Pro Flat |
| 0328-F2 | `packages/client/ui-primitives/src/client/CodeCard.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/CodeToolbar.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/CommandText.module.css` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/src/client/CommandText.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F2 | `packages/client/ui-primitives/tests/command-text.client.spec.tsx` | 代码、读文件、差异、终端、工具输入输出共用一个外壳，长的先露头尾各 8 行 |
| 0328-F8 | `packages/client/ui-primitives/src/client/markdown/JsonBlock.module.css` | 终端头加再跑一次和在终端里打开，收起后行数对齐；认不出的数据换进代码外壳 |
| 0330-D2 | `apps/desktop/src/directory-picker.ts` | 桌面版的系统选择框，不再用 |
| 0330-D2 | `apps/desktop/tests/directory-picker.spec.ts` | 桌面版系统选择框的用例 |
| 0330-D2 | `apps/web/tests/pin-browse-picker.overlay.yml` | 只为把选择器钉成应用内那种的测试配置 |
| 0330-D2 | `packages/api/workspace-controller/src/directory-picker.ts` | 目录选择的后台接口，不再用 |
| 0330-D2 | `packages/api/workspace-controller/tests/directory-picker.host.spec.ts` | 目录选择后台接口的用例 |
| 0330-D2 | `packages/client/ui-directory-picker-browse/` | 旧的应用内目录选择器和系统选择框，换成 @openatelier/file-picker |
| 0330-D2 | `packages/client/ui-directory-picker-native/` | 旧的应用内目录选择器和系统选择框，换成 @openatelier/file-picker |
| 0330-D2 | `packages/host/directory-picker-auto/` | 旧的应用内目录选择器和系统选择框，换成 @openatelier/file-picker |
| 0330-D2 | `packages/host/directory-picker-browse/` | 旧的应用内目录选择器和系统选择框，换成 @openatelier/file-picker |
| 0330-D2 | `packages/host/directory-picker-native/` | 旧的应用内目录选择器和系统选择框，换成 @openatelier/file-picker |
| 0330-D2 | `packages/host/directory-picker/` | 旧的应用内目录选择器和系统选择框，换成 @openatelier/file-picker |
| 0330-D2 | `snapshots/web/workspace-management/directory-browser.expected.md` | 旧目录选择器的快照 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/ReviewTab.module.css` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/ReviewTab.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/review-definition.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/src/client/review-store.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/changes-open.host.spec.ts` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |
| 0329-H6 | `packages/client/ui-deliverables/tests/review-tab.client.spec.tsx` | 改动文件的审阅页没有入口能打开，连同只为它存在的左右对比、原生打开接口和插槽一起删掉 |

## 生成物

| 变更号 | 路径 | 来源 |
|---|---|---|
| 1228-oa-channel | `pnpm-lock.yaml` | oa 命令与桌面主进程共用 @openatelier/identity 计算渠道目录 |
| 1228-keys | `pnpm-lock.yaml` | 目录、对话转接和插件市场共用后端契约包的密钥遮盖规则 |
| 1228-oa-pack | `pnpm-lock.yaml` | 命令行使用 @getpaseo/cli 的正式运行依赖，打包时带上同版官方入口和命令分块 |
| 1228-oa-contract | `pnpm-lock.yaml` | 命令行运行时从后端契约包读取命令归属表，随命令行安装该依赖 |
| 1228-oa-bin | `pnpm-lock.yaml` | 后端服务依赖命令行程序，桌面打包清单据此收录 @openatelier/oa-cli |
| 1228-references-lock | `pnpm-lock.yaml` | 会话控制器声明文件候选类型依赖 |
| 1228-backend-D3 | `pnpm-lock.yaml` | 桌面宿主装上后端服务，用到它的包各加依赖 |
| 1228-schedules | `pnpm-lock.yaml` | 定时清单依赖前端状态库和后端服务类型，测试使用假后端 |
| 1228-backend-D1 | `pnpm-lock.yaml` | 后端服务四个新包，和要用它们的九个包的依赖，锁文件跟着重记 |
| 1228-backend-D1 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 加 `@openatelier/backend-client` |
| 1228-cleanup-D1 | `pnpm-lock.yaml` | 桌面宿主和防休眠插件移除底座任务依赖 |
| 1228-cleanup-D1 | `docs/config-catalog.md` | 防休眠插件只注入工作区注册表 |
| 1228-cleanup-D1 | `docs/config-catalog.zh.md` | 防休眠插件只注入工作区注册表 |
| 1227-130 | `pnpm-lock.yaml` | 工作区改动清单复用对话树的虚拟列表依赖 |
| 1226-tools-D1 | `pnpm-lock.yaml` | 桌面宿主少一个依赖：自建的委派包删了，开子 agent 用 Paseo 自带的工具 |
| 1226-tools-D1 | `docs/config-catalog.md` | 跟着去掉委派包的一段，Paseo 适配包少一个注入 |
| 1226-tools-D1 | `docs/config-catalog.zh.md` | 跟着去掉委派包的一段，Paseo 适配包少一个注入 |
| 1226-tools-D1 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 包清单跟着去掉委派包 |
| 1225-drop-deepseek-D1 | `pnpm-lock.yaml` | 去掉内置 DeepSeek agent 适配包和它带来的依赖 |
| 1225-drop-deepseek-D2 | `docs/config-catalog.md` | 重新生成：去掉内置 DeepSeek agent 的配置 |
| 1225-drop-deepseek-D2 | `docs/config-catalog.zh.md` | 重新生成：去掉内置 DeepSeek agent 的配置 |
| 1225-drop-deepseek-D2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：包清单去掉内置 DeepSeek agent 的适配包 |
| 1225-drop-deepseek-D4 | `pnpm-lock.yaml` | 去掉只为内置 DeepSeek agent 装的依赖 |
| 1225-drop-deepseek-D4 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：插槽声明的行号 |
| 1225-usage-D3 | `docs/config-catalog.md` | 并入主线后重新生成 |
| 1225-usage-D3 | `docs/config-catalog.zh.md` | 并入主线后重新生成 |
| 1225-usage-D2 | `docs/config-catalog.md` | 重新生成：用量记账的新包 |
| 1225-usage-D2 | `docs/config-catalog.zh.md` | 重新生成：用量记账的新包 |
| 1225-roles-D5 | `pnpm-lock.yaml` | agent 预设的后台用工作区登记表和“没放进项目”的判断 |
| 1225-roles-D4 | `docs/config-catalog.md` | 重新生成：agent 角色页的包多了后台那一半 |
| 1225-roles-D4 | `docs/config-catalog.zh.md` | 重新生成：agent 角色页的包多了后台那一半 |
| 1225-roles-D4 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：设置插槽的行号跟上新页，补上模型与 CLI 第三批的一项 |
| 1225-roles-D3 | `pnpm-lock.yaml` | agent 预设页用到的包 |
| 1225-roles-D3 | `scripts/gen-cordis-catalog.ts` | agent 预设的两个后台服务归哪份说明 |
| 1225-roles-D3 | `scripts/gen-cordis-catalog-partition.spec.ts` | agent 预设的后台服务归哪份说明 |
| 1225-roles-D3 | `tsconfig.base.json` | 加 `@openatelier/settings-roles/types`、角色判断和仓库根目录两个公开入口的源码路径 |
| 1225-roles-D3 | `tsconfig.client.json` | `packages/oa/settings-roles` 分成两半，引界面那一半 |
| 1225-roles-D3 | `tsconfig.host.json` | `packages/oa/settings-roles` 分成两半，引后台那一半 |
| 1225-roles-D2 | `docs/config-catalog.md` | 重新生成：agent 角色页的新包 |
| 1225-roles-D2 | `docs/config-catalog.zh.md` | 重新生成：agent 角色页的新包 |
| 1224-catalog-D2 | `docs/config-catalog.md` | 配置目录加外观、通知、不休眠和子会话的设置 |
| 1224-catalog-D2 | `docs/config-catalog.zh.md` | 配置目录加外观、通知、不休眠和子会话的设置 |
| 1224-catalog-D2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 插槽目录加设置页、字体行和跟随外观的行 |
| 1224-appearance-D5 | `pnpm-lock.yaml` | 新包 @openatelier/settings-appearance 进锁文件；公共控件直接依赖代码主题包 |
| 1224-notices-D2 | `pnpm-lock.yaml` | 通知包用配置、设置表单和设置页的共用件 |
| 1224-canvas-D1 | `pnpm-lock.yaml` | 画布包用设置包的共用件填“画布设计”页 |
| 1224-general-D4 | `pnpm-lock.yaml` | 两个新包进锁文件 |
| 1224-host-D2 | `pnpm-lock.yaml` | 新包 @openatelier/settings-host 和主机包的新依赖进锁文件 |
| 1224-about-D4 | `pnpm-lock.yaml` | 新包 @openatelier/settings-about 进锁文件 |
| 1224-keys-D3 | `pnpm-lock.yaml` | 新包 @openatelier/settings-shortcuts 进锁文件 |
| 1224-settings-D3 | `pnpm-lock.yaml` | 设置包用主机包、搜索索引和错误类型，不再用底座的通用设置包 |
| 1225-usage-D1 | `apps/desktop-host/package.json` | 桌面宿主依赖用量记账的新包 |
| 1225-usage-D1 | `pnpm-lock.yaml` | 用量记账的新包，和内置 DeepSeek 包读会话日志用到的依赖 |
| 1225-usage-D1 | `scripts/verify-package-readme-model-experience.ts` | 用量记账的包不碰模型输入 |
| 1225-usage-D1 | `tsconfig.base.json` | 加新包 `@openatelier/settings-usage` 的源码路径 |
| 1225-usage-D1 | `tsconfig.host.json` | 引新包 `packages/oa/settings-usage` |
| 1225-roles-D1 | `apps/desktop-host/package.json` | 桌面宿主依赖 agent 角色页的新包 |
| 1225-roles-D1 | `pnpm-lock.yaml` | agent 角色页的新包 |
| 1225-roles-D1 | `scripts/gen-cordis-catalog.ts` | agent 角色的远程服务归哪份说明 |
| 1225-roles-D1 | `scripts/gen-cordis-catalog-partition.spec.ts` | agent 角色的远程服务归哪份说明 |
| 1225-roles-D1 | `scripts/verify-package-readme-model-experience.ts` | agent 角色页的包不碰模型输入 |
| 1225-roles-D1 | `tsconfig.base.json` | 加新包 `@openatelier/settings-roles`、角色类型和 agent 市场两个公开入口的源码路径 |
| 1225-roles-D1 | `tsconfig.client.json` | 引新包 `packages/oa/settings-roles` |
| 1224-models-D1 | `apps/desktop-host/package.json` | 桌面宿主依赖模型与 CLI 页的新包 |
| 1224-models-D1 | `pnpm-lock.yaml` | 模型与 CLI 页的新包 |
| 1224-models-D1 | `scripts/verify-package-readme-model-experience.ts` | 模型与 CLI 页的包不碰模型输入 |
| 1224-models-D1 | `tsconfig.base.json` | 加新包 `@openatelier/settings-models`（连同 `client/looks`）的源码路径，和 Claude、Codex 两个包的 `settings-file` 源码路径 |
| 1224-models-D1 | `tsconfig.client.json` | 引新包 `packages/oa/settings-models` |
| 1224-models-D1 | `tsconfig.host.json` | 引新包 `packages/oa/settings-models` |
| 1225-models-D1 | `pnpm-lock.yaml` | 模型与 CLI 页运行时直接用 Claude、Codex 两个包，改成正式依赖 |
| 1225-talk-D1 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 因为没登录、没填密钥停下的那一行不显示错误码，缺什么由输入框位置的提示说 |
| 1225-talk-D1 | `packages/client/ui-chat/src/client/locale.ts` | 没填密钥停下的那一行只说“已经做的都留着”，原因不说两遍 |
| 1225-talk-D1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 没填密钥停下的那一行只说“已经做的都留着” |
| 1225-talk-D1 | `pnpm-lock.yaml` | 对话输入框包用到模型与 CLI 页和终端的契约 |
| 1225-talk-D1 | `scripts/gen-cordis-catalog.ts` | 登记浏览器这半的服务 `cliSetup`，接口写在 `packages/oa/settings-models/README.md` |
| 1225-talk-D1 | `tsconfig.base.json` | 加 `@openatelier/settings-models/client/setup` 的源码路径 |
| 1224-market-D1 | `apps/desktop-host/package.json` | 桌面宿主依赖 agent 市场页的新包 |
| 1224-market-D1 | `pnpm-lock.yaml` | agent 市场页的新包 |
| 1224-market-D1 | `scripts/verify-package-readme-model-experience.ts` | agent 市场页的包不碰模型输入 |
| 1224-market-D1 | `tsconfig.base.json` | 加新包 `@openatelier/agent-market` 的源码路径，和它用到的下载、任务队列、状态跟随 |
| 1224-market-D1 | `tsconfig.client.json` | 引新包 `packages/oa/agent-market` |
| 1224-market-D1 | `tsconfig.host.json` | 引新包 `packages/oa/agent-market` |
| 1224-plugins-D1 | `apps/desktop-host/package.json` | 桌面宿主依赖界面插件页的新包 |
| 1224-plugins-D1 | `pnpm-lock.yaml` | 界面插件页的新包，对话组件包加设置和图标的依赖 |
| 1224-plugins-D1 | `scripts/verify-package-readme-model-experience.ts` | 界面插件页的包不碰模型输入 |
| 1224-plugins-D1 | `tsconfig.base.json` | 加新包 `@openatelier/plugin-market`、插件图标、废纸篓和试跑判断的源码路径 |
| 1224-plugins-D1 | `tsconfig.client.json` | 引新包 `packages/oa/plugin-market` |
| 1224-plugins-D1 | `tsconfig.host.json` | 引新包 `packages/oa/plugin-market` |
| 0337-W1 | `pnpm-lock.yaml` | 网页宿主随工作区安装内置界面包 |
| 0329-G3 | `pnpm-lock.yaml` | 打开桥的登录按钮用到 react 和对话的插槽类型 |
| 0329-G3 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 目录表多出登录按钮这一项 |
| 0332-D1 | `packages/api/session-controller/README.i18n.yaml` | 会话可提前显示消息，发送失败撤回并恢复空白状态 |
| 0332-D1 | `packages/client/ui-chat/README.i18n.yaml` | 发送时显示消息，消息入列后到收到运行状态前持续显示工作中 |
| 0332-D1 | `packages/client/ui-conversation/README.i18n.yaml` | 发送外部会话消息时立即回显并暂时收起草稿，失败后恢复 |
| 0332-D1 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 重新生成提前显示消息的会话接口 |
| 0329-W1 | `pnpm-lock.yaml` | 流程图卡排位置用的 @dagrejs/dagre 3.1.5（带 @dagrejs/graphlib 4.1.0） |
| 0329-R2 | `docs/config-catalog.md` | 重新生成：合并请求包 |
| 0329-R2 | `docs/config-catalog.zh.md` | 重新生成：合并请求包 |
| 0329-R2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：合并请求包 |
| 0329-R2 | `pnpm-lock.yaml` | 合并请求包的依赖 |
| 0328-G11 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 重新生成：画布组件正文多了定时任务详情 |
| 0328-G11 | `pnpm-lock.yaml` | 打开桥依赖定时任务的两个包 |
| 0328-G8 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 重新生成：请求插槽、收尾和分隔行的操作位、计划那行 |
| 0328-E00 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog 生成：权限档和定时任务的新接口 |
| 0328-E3 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 一轮结尾的用量插口，弹层只列知道的行 |
| 0328-E2 | `pnpm-lock.yaml` | 胶囊读后台任务、目标、子 agent 投影的依赖 |
| 0307-P1 | `pnpm-lock.yaml` | 私有身份包 |
| 0307-P1 | `docs/config-catalog.md` | 私有身份包的 ESM 源入口 |
| 0307-P1 | `docs/config-catalog.zh.md` | 私有身份包的 ESM 源入口 |
| 0307-S1 | `pnpm-lock.yaml` | 桌面渠道身份、开发隔离与私有包打包 |
| 0307-D1 | `docs/config-catalog.md` | workspace-controller 的 productDirectory 配置 |
| 0307-D1 | `docs/config-catalog.zh.md` | workspace-controller 的 productDirectory 配置 |
| 0307-D2 | `pnpm-lock.yaml` | 内置发送路径读取启动快照 |
| 0307-P2 | `docs/config-catalog.md` | 私有品牌插件的源入口 |
| 0307-P2 | `docs/config-catalog.zh.md` | 私有品牌插件的源入口 |
| 0307-P2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 品牌插件的四个插槽 |
| 0307-P2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 私有品牌插件清单 |
| 0307-D6 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 桌面组合检查和身份选项的 Host 服务目录 |
| 0307-D6 | `pnpm-lock.yaml` | 桌面组合和启动身份检查 |
| 0311-P1 | `pnpm-lock.yaml` | 五个私有包的依赖、ACP 类型和 Paseo 发布包 |
| 0311-P1 | `docs/config-catalog.md` | 目录、两家提供方和私有运行时的源入口，私有运行时的部署配置 |
| 0311-P1 | `docs/config-catalog.zh.md` | 目录、两家提供方和私有运行时的源入口，私有运行时的部署配置 |
| 1226-paseo-D1 | `pnpm-lock.yaml` | Paseo 0.22.4 和 Claude SDK 0.3.354 的解析结果 |
| 0311-D3 | `pnpm-lock.yaml` | 排除 Claude SDK 0.3.354 平台包，恢复模型适配和 OAR 的 MCP SDK 1.31.0、ws 8.21.3，测试的 yaml 2.9.0 及文档站不加载 qrcode 的解析 |
| 0311-P1 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 私有 Paseo 运行时列入可加载插件 |
| 0311-D4 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | Host 目录生成物，@deepseek-ai/dsh-workspace / activities → workspaceRegistry。@deepseek-ai/dsh-workspace / Activity → workspaceRegistry。@deepseek-ai/dsh-workspace / ActivityRegistry → workspaceRegistry。@deepseek-ai/dsh-workspace / ActivitySource → workspaceRegistry。@deepseek-ai/dsh-cordis-host-runner / ApprovalRequestId → event/cordis/request-run、event/cordis/request-run-resolved。@deepseek-ai/dsh-agent-loop / Config → agentLoop。@deepseek-ai/dsh-mcp-client / Config → mcpClientHost。@deepseek-ai/dsh-client-ui-im-connector / ImBotId → imConnectorController。@deepseek-ai/dsh-im-connector / ImBotId → imConnector。@deepseek-ai/dsh-workspace / InterruptibleActivityLogger → workspaceRegistry。@deepseek-ai/dsh-workspace / InterruptibleActivityRegistry → workspaceRegistry。@deepseek-ai/dsh-agent / ModelSelection → agentDefaultModel、subagents、event/agent/pre-step、event/subagent/end、event/subagent/start。@deepseek-ai/dsh-api-session-controller / PromptContentPart → sessionController。@deepseek-ai/dsh-attachment / PromptContentPart → attachments、subagents。@deepseek-ai/dsh-api-session-controller / SessionSearchRequest → sessionController。@deepseek-ai/dsh-session-query / SessionSearchRequest → sessionQuery。@deepseek-ai/dsh-session-title / SessionTitleProviderId → sessionQuery。@deepseek-ai/dsh-workspace / ShutdownReason → workspaceRegistry。@deepseek-ai/dsh-mcp-client / StdioConfig → mcpClientHost。@deepseek-ai/dsh-workspace / StopResult → workspaceRegistry。@deepseek-ai/dsh-tools / ToolCallResult → tools、event/tools/execute、event/tools/post-execute、event/tools/pre-execute、event/tools/ptc-dispatch-log、event/tools/result。@deepseek-ai/dsh-experimental-claude-code-mods / ToolCallResult → claudeCodeMods。@deepseek-ai/dsh-workspace / WorkspaceId → sessionController、workspaceController |
| 0311-P2 | `pnpm-lock.yaml` | 仅更新 agent-directory 的导入项，登记写锁、校验、Typert 及无头客户端夹具所需依赖 |
| 0311-P2 | `docs/config-catalog.md` | 目录插件的注入项、首帧时限和写锁交接等待时限 |
| 0311-P2 | `docs/config-catalog.zh.md` | 目录插件的注入项、首帧时限和写锁交接等待时限 |
| 0311-P2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 将目录列入可加载插件 |
| 0311-P3 | `docs/config-catalog.md` | 内置 DeepSeek 提供方列入可加载插件，登记 Host 服务依赖 |
| 0311-P3 | `docs/config-catalog.zh.md` | 内置 DeepSeek 提供方列入可加载插件，登记 Host 服务依赖 |
| 0311-P3 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 内置 DeepSeek 提供方列入可加载插件，登记 Host 服务依赖 |
| 0311-P4 | `docs/config-catalog.md` | Paseo 的 Claude 提供方列入可加载插件，登记会话窗口、积压和答复确认时限 |
| 0311-P4 | `docs/config-catalog.zh.md` | Paseo 的 Claude 提供方列入可加载插件，登记会话窗口、积压和答复确认时限 |
| 0311-P4 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | Paseo 的 Claude 提供方列入可加载插件 |
| 0311-D1 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 活动登记的销毁确认参数和恢复状态 |
| 0311-D21 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 并入 alpha-2.0 后重新生成 |
| 0310-P1 | `pnpm-lock.yaml` | agent 协议标识和画布七个私有包 |
| 0310-D1 | `pnpm-lock.yaml` | 三个包依赖 ui-session |
| 0310-D1 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 右栏三处对话插槽加 onScreen |
| 0310-P1 | `docs/config-catalog.md` | agent 协议标识和画布七个私有包的源入口 |
| 0310-P1 | `docs/config-catalog.zh.md` | agent 协议标识和画布七个私有包的源入口 |
| 0310-P1 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 画布七个私有包清单 |
| 0310-P1 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 画布、外框、对话组件契约声明的插槽 |
| 0310-D5 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 标明浏览器模块包支持配置 |
| 0310-D5 | `docs/config-catalog.md` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `docs/config-catalog.zh.md` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 浏览器必需条目配置和启动审计 |
| 0310-D5 | `pnpm-lock.yaml` | 浏览器必需条目配置和启动审计 |
| 0310-D2 | `docs/config-catalog.md` | 工作区的宿主导航、等待时限和最近视图配置 |
| 0310-D2 | `docs/config-catalog.zh.md` | 工作区的宿主导航、等待时限和最近视图配置 |
| 0310-P6 | `docs/config-catalog.md` | 正文认领等待时限 |
| 0310-P6 | `docs/config-catalog.zh.md` | 正文认领等待时限 |
| 0310-P6 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 对话组件与工作区导航的配置标识 |
| 0310-P6 | `pnpm-lock.yaml` | 对话组件依赖和最近会话的文本搜索索引 |
| 0310-P7 | `pnpm-lock.yaml` | 嵌入正文依赖 |
| 0310-P7 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 对话卡嵌入正文的会话级插座 |
| 0310-D4 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 标明右栏支持宿主页面命令配置 |
| 0310-D4 | `docs/config-catalog.md` | 页面命令宿主配置 |
| 0310-D4 | `docs/config-catalog.zh.md` | 页面命令宿主配置 |
| 0310-D4 | `pnpm-lock.yaml` | 页面命令宿主配置依赖 |
| 0310-P2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 标明外框提供的舞台和浮岛插槽 |
| 0310-P2 | `pnpm-lock.yaml` | 外框的布局、主题、会话和浏览器测试依赖 |
| 0310-P4 | `pnpm-lock.yaml` | 主机身份文件和远程服务依赖 |
| 0310-P5 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 登记设置外壳的浮层 |
| 0310-P5 | `pnpm-lock.yaml` | 设置外壳的插槽、权限、命令和会话依赖 |
| 0310-D7 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 生成本机身份服务的模型目录 |
| 0310-D3 | `pnpm-lock.yaml` | 计划点击的无头浏览器测试依赖 |
| 0310-P8 | `pnpm-lock.yaml` | 地址桥接入右栏、上下文菜单和语言服务 |
| 0310-D7 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 生成画布存储服务的模型目录，写入协议带关页签、关卡、收回占位卡和新状态，回执带提交版本 |
| 0310-P3 | `pnpm-lock.yaml` | 画布的存储领域、远程服务、右栏页面命令和测试依赖 |
| 0310-P3 | `docs/config-catalog.md` | 画布注入存储领域 |
| 0310-P3 | `docs/config-catalog.zh.md` | 画布注入存储领域 |
| 0310-D7 | `pnpm-lock.yaml` | desktop-host 增加七个画布插件依赖 |
| 0310-P9 | `pnpm-lock.yaml` | 品牌插件移除旧侧栏开发依赖 |
| 0310-P9 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 移除品牌插件在旧侧栏的标记和标题登记 |
| 0313-D1 | `docs/config-catalog.md` | ui-theme 的 allowedPreferences 配置 |
| 0313-D1 | `docs/config-catalog.zh.md` | ui-theme 的 allowedPreferences 配置 |
| 0313-D2 | `docs/config-catalog.md` | ui-theme 的 allowedPreferences 说明改成只从用户层以下读 |
| 0313-D2 | `docs/config-catalog.zh.md` | ui-theme 的 allowedPreferences 说明改成只从用户层以下读 |
| 0313-D3 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布组件契约加了 attention（对话组件报在跑），画布插槽的出处行号跟着移 |
| 0313-D4 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布卡片记录加了 pinned 和 ScreenRect |
| 0313-D5 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布写入的 CanvasChange 加了 move-tab（并成页签） |
| 0313-D6 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布组件契约删了 attention（Esc 不再还原放大的卡） |
| 0313-D7 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布卡片记录的 pinned 换成 PinnedPlace（多了固定时的缩放比 scale） |
| 0313-P10 | `pnpm-lock.yaml` | 对话插件加会话状态和快捷键两个开发依赖（浮岛的未读数和键位） |
| 0313-D10 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳加了浮岛的画布段插槽 `oa.shell.island.canvas`，浮岛项顺序改了说明，对话插件的浮岛项改到 island.tsx |
| 0313-P11 | `pnpm-lock.yaml` | 对话插件加 ui-layout、api-remotes、util-workspace-path 三个开发依赖（会话面板挂在外壳浮层、按主机家目录缩写工作区路径） |
| 0313-D11 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约加了浮岛元素属性 ISLAND_ATTRIBUTE，浮岛插槽的出处行号跟着移；对话插件的浮岛项和会话面板换了文件 |
| 0313-D15 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了打开会话的 near、choosing 和 FocusTarget，画布插槽的出处行号跟着下移 |
| 0313-D17 | `pnpm-lock.yaml` | 主机包加连接服务 dsh-client-connection 开发依赖（G8 跟着连接状态判断启动、重连、失败） |
| 0313-D19 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了没收尾的东西 `unfinished`，画布插槽的出处行号跟着下移 |
| 0313-D19 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布存储的 `ensureCanvas` 改成找默认画布、没有就建在最前，说明跟着改 |
| 0313-D20 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了联动的 opens、resource 场景和摘要字段，画布插槽的出处行号跟着移 |
| 0313-D20 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布卡片记录加了 links（CardLinks）、卡片补丁加了 links、组件记录加了 openedFrom |
| 0313-D42 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约加了提示条和确认框的类型，外壳插槽的出处行号跟着下移 |
| 0313-D44 | `pnpm-lock.yaml` | 外壳、画布、对话插件加品牌包 ui-brand 依赖（G4 图标表只在品牌包一处） |
| 0313-D45 | `pnpm-lock.yaml` | 设置插件加品牌包 ui-brand 依赖（浮岛的设置齿轮从图标表取） |
| 0313-D49 | `pnpm-lock.yaml` | 新的搜索插件和它的依赖（pinyin-pro 3.29.5、dsh-util-text-search 等），对话插件加搜索插件依赖 |
| 0313-D64 | `pnpm-lock.yaml` | 对话插件加子 agent 插件 ui-subagent 依赖（对话组件收「子 agent」这一类联动，照它导出的地址规则解出会话） |
| 0313-D67 | `pnpm-lock.yaml` | 对话插件加 ui-reference 依赖（文件菜单「添加到对话…」由画布上的对话插件选进哪个对话） |
| 0313-D69 | `pnpm-lock.yaml` | 画布插件加 dsh-util-file-drag 依赖（拖文件进卡时认出本软件自己的拖动） |
| 0313-D49 | `docs/config-catalog.md` | 由 `gen-config-catalog` 生成：无配置插件表加搜索插件 |
| 0313-D49 | `docs/config-catalog.zh.md` | 由 `gen-config-catalog` 生成：无配置插件表加搜索插件 |
| 0313-D49 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 `gen-plugin-packages` 生成：包清单加搜索插件 |
| 0313-D50 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳浮层插槽多了搜索面板 `search.panel` |
| 0313-D53 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 kindOf、titleOf 和 ComponentKindLook，画布插槽的出处行号跟着下移 |
| 0313-D54 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 cardNameOf 和 CardName，画布插槽的出处行号跟着下移 |
| 0313-D55 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 sightOf、unfinishedOf 和 CardSight，画布插槽的出处行号跟着下移 |
| 0313-D22 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了「建会话中」的插槽 `canvas.component.starting`、打开的 inNewCard 和 placesOf，画布插槽的出处行号跟着移 |
| 0313-D9 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约删了创建界面和图标两个插槽（宫格页签替掉了），组件登记换成 glyph、color、order、inGrid、start，画布插槽的出处行号跟着移 |
| 0313-D24 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约的 glyph 回到 IconName、新卡加了 pointer 落点，画布插槽的出处行号跟着移 |
| 0313-D25 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了页签菜单目标 canvas-tab，画布插槽的出处行号跟着移 |
| 0313-D25 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布存储的 CanvasChange 加了 component-alias（页签名），说明跟着改 |
| 0313-D27 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：菜单图标多了 value、画布登记了按种类画的菜单图标，画布契约加了「⌄ n」菜单目标 canvas-card-tabs，画布插槽的出处行号跟着移 |
| 0313-D28 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了「⋯」菜单目标 canvas-card-more，画布插槽的出处行号跟着移 |
| 0313-D58 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约 inNewCard 的说明多了一行，画布插槽的出处行号跟着下移 |
| 0313-D56 | `pnpm-lock.yaml` | 外壳、画布插件加 dsh-client-ui-primitives 开发依赖（撤销按钮、缩放胶囊的提示换成 DSH Tooltip） |
| 0313-D61 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了联动场景、opens 的形状，插槽的出处行号跟着移（L1） |
| 0313-D61 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布存储删了卡级 links、加了页签的 linkRules、去处卡的 linkGroups 和 component-links 改动（L1） |
| 0313-D80 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳的浮岛插槽换成四边栏的 `oa.shell.bar.canvas`、`oa.shell.bar.button`（E1），插槽出处行号跟着移 |
| 0313-D80 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布页签记录加了可选的 `projectDir`（E5） |
| 0313-D82 | `pnpm-lock.yaml` | 外壳插件加 dsh-client-ui-context-menu 开发依赖（栏的右键菜单，E1 第二合） |
| 0313-D65 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 pointLink、对话的插槽契约加了 pointFile，插槽的出处行号跟着移（L3） |
| 0313-D31 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了组件的 tabMenu 和 CanvasTabMenuItem、CardName 的说明，画布插槽的出处行号跟着移 |
| 0313-D31 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布卡记录加了可选的 tabStripCollapsed、name，卡的补丁字段跟着加 |
| 0313-D95 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布记录加了可选的模式 `extent`（模式 + 范围起点），画布补丁字段跟着加，可写 null 换回无限画布（C8） |
| 0313-D68 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约 CardSummary 加了 z、对话插件契约加了 canAttach/attach，插槽的出处行号跟着移（L4） |
| 0313-D70 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 filesDropLabel、dropFiles 和 canvas-files 菜单目标，插槽的出处行号跟着移（L6） |
| 0313-D74 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 KIND_MENU_ICON、对话插件删了自己的两个菜单图标渲染器，插槽的出处行号跟着移（C1 这一批） |
| 0313-D78 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 CanvasView 和 `view`，插槽的出处行号跟着移（C11） |
| 0313-D84 | `pnpm-lock.yaml` | 外壳插件加 dsh-client-shortcuts 开发依赖（⇧⌘\ 藏起所有栏，E1 第三合） |
| 0313-D38 | `pnpm-lock.yaml` | 我们插件的依赖段照 verify-package-dependencies 改（插件互引只放开发依赖、workspace:~；hosts 补 zod），锁文件跟着重记（静态检查清零） |
| 0313-D103 | `pnpm-lock.yaml` | 画布、对话、卡内正文、搜索加 dsh-error 依赖（预料中的失败改用 HarnessError，静态检查清零） |
| 0313-D105 | `pnpm-lock.yaml` | ui-reference、ui-session、ui-sidebar-right、ui-theme、ui-workspace 加 dsh-error 依赖（D104） |
| 0313-D125 | `pnpm-lock.yaml` | 快捷键服务多一个开发依赖 dsh-client-ui-slots |
| 0313-D133 | `pnpm-lock.yaml` | 画布插件加 dsh-client-web 开发依赖（窗口外框用例用 DSH 的 isDraggableAt 判点，G5） |
| 0313-D137 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约加了 barVisibility 和 BarVisibility，画布卡片上下文多了 barVisibility，出处行号跟着移 |
| 0313-D106 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：卡内对话正文 body.tsx 多了两行 import（HarnessError 和错误码），插槽出处行号跟着移（静态检查清零） |
| 0313-D87 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约加了栏按钮描述 `BarButtonInfo`、`BarButtonsService`，外壳插槽的出处行号跟着下移（E1 第四合） |
| 0313-D88 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳确认框的清单项加了「去看看」`go`（C7 第二合） |
| 0313-D89 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布列表契约加了起名挑色小卡的 `naming` 和命令，插槽出处行号跟着移（C7 第三合） |
| 0313-D91 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：按名字画菜单图标的 `NamedMenuIcon` 改由外壳登记，`contextMenu.icon` 的登记方从画布换成外壳（E1 第四合） |
| 0313-D141 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了卡和页签的状态（`status`、`TabStatus`、`statusOf`、`tabStatusOf`），插槽的出处行号跟着移（K9） |
| 0313-D39 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布存储 `write` 多一个参数 `WriteTicket`（窗口写入的编号，Host 按号落盘） |
| 0313-D108 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布存储 `write` 的说明带上迟到的写入被拒 |
| 0313-D113 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布存储 `write` 的说明带上写入票不对（格式不对、号远超窗口的）在排队前就拒 |
| 0313-D109 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布登记缩放胶囊前面的插槽 `oa.canvas.zoom.leading`，「叠着 N」放在那里（C6） |
| 0313-D94 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布登记缩放胶囊（栏按钮 zoom）和缩放条（contextMenu.content），外壳契约加了 barInsets、barMenuPoint 后出处行号跟着移（C2） |
| 0313-D151 | `pnpm-lock.yaml` | 外壳加 @openatelier/hosts 开发依赖（G8 栏按钮读后台连接状态，D150），锁文件跟着重记 |
| 0313-D155 | `pnpm-lock.yaml` | 网页入口加 @openatelier/shell 开发依赖（G8 启动屏，D154），锁文件跟着重记 |
| 0313-D161 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约 TabStatus 加了 `connecting`（K9 补），插槽的出处行号跟着移 |
| 0313-D225 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约 `view.seen` 的说明多了一行（焦点卡立刻算正在看），插槽的出处行号跟着移 |
| 0313-D221 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 `isOutOfReach`（过目单 141 断着的卡不接文件），插槽的出处行号跟着移 |
| 0313-D164 | `pnpm-lock.yaml` | 新包 @openatelier/notices（E6，D162）进锁文件 |
| 0313-D173 | `pnpm-lock.yaml` | 通知包加浏览器那一半的依赖（react、zod、ui-primitives、ui-layout、ui-renderer、store、locale、外壳等，E6，D172） |
| 0313-D179 | `pnpm-lock.yaml` | 对话组件加开发依赖：通知包、ui-approval、ui-user-questions（对话发通知、在通知里批和答，E6，D178） |
| 0313-D200 | `pnpm-lock.yaml` | 桌面宿主依赖通知插件（E6） |
| 0313-D209 | `pnpm-lock.yaml` | 通知包的 zod 从 dependencies 挪到 devDependencies（E6，D207） |
| 0313-D168 | `docs/config-catalog.md` | 新包 @openatelier/notices 的源入口（E6） |
| 0313-D168 | `docs/config-catalog.zh.md` | 新包 @openatelier/notices 的源入口（E6） |
| 0313-D170 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 `gen-plugin-packages` 生成：包清单加通知包（E6） |
| 0313-D175 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：摘进 E6 分支的 D240 是按开发员二分支上的外壳契约算的出处行号，在 E6 这棵树上重算（E6） |
| 0313-D177 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加 `registerEdgeMarks`（屏幕外小点），插槽的出处行号跟着移（E6） |
| 0313-D240 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加 describePlace、PlaceDescription（E3），画布按钮注入加 canvasMarkLevel（C7），插槽的出处行号跟着移 |
| 0313-D236 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加了 `isReadOnly` / `ReadOnlyStatus`（断着的卡输入框让位），插槽的出处行号跟着移 |
| 0313-D287 | `pnpm-lock.yaml` | 对话组件加开发依赖 ui-chat（选字交互那格登记在 `conversation.chat.text-interaction`，过目单 157） |
| 0313-D288 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：`conversation.chat.text-interaction` 多了对话组件的 NothingOffered（只读对话选字什么都不出，过目单 157） |
| 0313-D320 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约 alwaysNew 说明写长（联动 A1）、加 placeWords / sideWords / PlaceWords（地方的说法收归画布），插槽的出处行号跟着移 |
| 0313-D321 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：画布契约加 whereChooserWords / WhereChooserWords（「去哪一张」外框的字收归画布），插槽的出处行号跟着移 |
| 0313-D322 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：合进 alpha-2.0（边栏三单）后画布契约和外壳契约的行号叠在一起，插槽的出处行号重算 |
| 0313-D325 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约 BarButtonsService 加 anchorOf（审查 2.4 + 5.3），插槽的出处行号跟着移 |
| 0313-D323 | `pnpm-lock.yaml` | 通知包加开发依赖 dsh-util-values（行视图比较用 deepEqualJson，审查 4.2） |
| 0313-D342 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：画布记录、canvas-patch、create-canvas 多了栏的摆法（barLayout、barsHidden，CanvasBarLayout / CanvasBarRow） |
| 0313-D342 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：`oa.shell.bar.button` 的 BarButtonProps 多了 segment（顶栏正中段） |
| 0313-D327 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：删掉叠卡整套后画布契约少了 `oa.canvas.zoom.leading`（「叠着 N」小牌的插槽）和 ZOOM_CHIP_LEADING_SLOT，插槽的出处行号跟着移 |
| 0313-D329 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：component-chat 契约 adoptDraft 说明写长（新页签草稿只认自己打的字），插槽的出处行号跟着移 |
| 0313-D330 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约加 BarEdgePixels、BarInsets.clip（裁线）和 BarsAsideService（放大期间把栏拿掉），插槽的出处行号跟着移 |
| 0313-D354 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成：删顶栏正中段后画布记录里栏的一行（CanvasBarRow）只剩 start、end |
| 0313-D354 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：`oa.shell.bar.button` 的 BarButtonProps 只剩 edge（segment 跟着正中段删了），插槽的出处行号跟着移 |
| 0313-D401 | `pnpm-lock.yaml` | 通知和画布测试从对话卡契约读取场景 |
| 0313-D401 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 场景声明移到对话卡后，重新生成插槽出处 |
| 0313-D403 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 对话卡内容插槽声明移到浏览器服务，重新生成插槽出处 |
| 0313-D382 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成，画布种类登记新增 mergeSame，更新插槽出处行号 |
| 0313-D380 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成，画布契约新增跨画布查询 `storedComponentsOf`，两个插槽的出处行号随之更新 |
| 0313-D381 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成，对话组件契约新增 takenSessions，更新插槽出处行号 |
| 0313-D361 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 生成：外壳契约增加 accentColor，三个插槽的来源行号随之更新 |
| 0313-D404 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 重新生成，更新联动项和已占会话查询注释之后的插槽出处行号 |
| 0313-D520 | `pnpm-lock.yaml` | 内嵌对话把工作区切换交给对话组件，移除对 ui-workspace 的直接依赖 |
| 0313-D520 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 重新生成，更新画布状态写入结果与对话工作区切换接口后的插槽出处 |
| 0315-D700 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 重新生成，收录输入栏的画面槽，更新它之后的插槽出处行号 |
| 0315-D702 | `docs/config-catalog.md` | 由 `gen-config-catalog` 重新生成，shortcuts 不再有配置 |
| 0315-D702 | `docs/config-catalog.zh.md` | 由 `gen-config-catalog` 重新生成，shortcuts 不再有配置 |
| 0315-D702 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 `gen-plugin-packages` 重新生成，shortcuts 不再有配置 |
| 0315-D703 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 重新生成，输入栏和画面槽的 owner props 多了工作区选择器 |
| 0313-D500 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 `gen-cordis-catalog` 生成，画布移动页签带来源卡，合并时校验两边页签的归属和状态 |
| 0313-D500 | `pnpm-lock.yaml` | 画布后台结算使用 JSON 结构比较，将已有的 dsh-util-values 调整为运行依赖 |
| 0315-D651 | `pnpm-lock.yaml` | 输入框模型和嵌入对话所用的工作区依赖 |
| 0315-D651 | `docs/config-catalog.md` | 配置目录登记输入框模型库 |
| 0315-D651 | `docs/config-catalog.zh.md` | 中文配置目录登记输入框模型库 |
| 0315-D656 | `pnpm-lock.yaml` | 输入框模型使用 dsh-error 包的结构化错误和错误消息 |
| 0315-D707 | `pnpm-lock.yaml` | 卡内对话输入框使用品牌包的 v1 令牌和图标 |
| 0315-D708 | `pnpm-lock.yaml` | 位置条使用工作区选择器工厂的类型 |
| 0315-D709 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 生成输入栏画面登记与会话绑定字段 |
| 0315-D710 | `pnpm-lock.yaml` | 输入框画廊用已有的 React、Vite 和 Playwright 测试依赖 |
| 0315-D711 | `pnpm-lock.yaml` | 位置条使用工作区路径缩写工具 |
| 0315-D713 | `pnpm-lock.yaml` | 输入框模型使用权限预设服务的类型 |
| 0315-D711 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 更新会话面板声明的源码位置 |
| 0314-D601 | `pnpm-lock.yaml` | 记录桌面宿主和对话树依赖 |
| 0314-D601 | `docs/config-catalog.md` | 重新生成含对话树的配置目录 |
| 0314-D601 | `docs/config-catalog.zh.md` | 重新生成含对话树的中文配置目录 |
| 0314-D601 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 登记画布对话树的组件主体 |
| 0314-D602 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成可挂载的对话树插件记录 |
| 0316-D801 | `pnpm-lock.yaml` | 记录对话树模型的工作区依赖 |
| 0316-D803 | `docs/config-catalog.md` | 生成含对话树模型的配置目录 |
| 0316-D803 | `docs/config-catalog.zh.md` | 生成含对话树模型的中文配置目录 |
| 0316-D850 | `pnpm-lock.yaml` | 记录对话树页签画面和适配层的工作区依赖 |
| 0316-D851 | `pnpm-lock.yaml` | 记录对话树页签画廊用的测试依赖 |
| 0316-D852 | `pnpm-lock.yaml` | 记录对话树页签去掉侧边栏依赖 |
| 0316-D853 | `pnpm-lock.yaml` | 记录对话树页签第②批的远程访问依赖 |
| 0316-D854 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 `gen-client-catalog` 重新生成，画布组件主体槽的对话树占用者改成新页签画面 |
| 0316-D808 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成单条归档结果的宿主服务目录 |
| 0316-D810 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成带确认集合的工作区宿主服务目录 |
| 0316-D855 | `pnpm-lock.yaml` | 更新对话树模型与页签的依赖，移除本批未用的菜单和远程访问引用 |
| 0316-D856 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 重新生成对话树页签包说明 |
| 0316-D902 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成输入框画面插槽目录 |
| 0316-D903 | `pnpm-lock.yaml` | 按工作区依赖复用会话引用语法 |
| 0316-D904 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 按嵌入面板登记生成插槽目录 |
| 0316-D858 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成，记录旧会话菜单槽的共享工厂声明 |
| 0316-D960 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 更新画布归档状态扩展后的两处插槽来源行号 |
| 0321-D1030 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 删除窄卡更多菜单后重新生成画布两处插槽来源行号 |
| 0321-D1031 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 按合并后的栏种类和卡头契约重新生成画布两处插槽来源 |
| 0316-D812 | `docs/subsystems/workspace.md` | 生成全局置顶移动的宿主契约和工作区双语文档 |
| 0316-D812 | `docs/subsystems/workspace.zh.md` | 生成全局置顶移动的宿主契约和工作区双语文档 |
| 0316-D812 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 生成全局置顶移动的宿主契约和工作区双语文档 |
| 0316-D814 | `docs/subsystems/workspace.md` | 只读归档时间查询的宿主 API 目录和工作区双语文档 |
| 0316-D814 | `docs/subsystems/workspace.zh.md` | 只读归档时间查询的宿主 API 目录和工作区双语文档 |
| 0316-D814 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 只读归档时间查询的宿主 API 目录和工作区双语文档 |
| 0316-D821 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 生成会话创建时间的 API 目录 |
| 0316-D819 | `pnpm-lock.yaml` | 仅登记对话树引用的搜索服务 |
| 0316-D824 | `docs/subsystems/workspace.md` | 生成工作区脱离记录查询 detachedRecord 的公开文档和宿主 API 目录 |
| 0316-D824 | `docs/subsystems/workspace.zh.md` | 生成工作区脱离记录查询 detachedRecord 的公开文档和宿主 API 目录 |
| 0316-D824 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 生成工作区脱离记录查询 detachedRecord 的公开文档和宿主 API 目录 |
| 0316-D830 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 生成 ISessions.applyDetachedSessions 客户端接口目录 |
| 0316-D832 | `pnpm-lock.yaml` | 树模型从工作区服务改用会话纯函数的运行时依赖锁 |
| 0321-D1086 | `pnpm-lock.yaml` | 终端页签组件包的依赖锁 |
| 0321-D1086 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：登记终端页签组件包 |
| 0321-D1086 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：登记终端页签组件包 |
| 0321-D1086 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：终端页签组件包的正文 TerminalTab |
| 0321-D1086 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog 生成：终端控制器按目录归属的端点 |
| 0321-D1086 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成：登记终端页签组件包 |
| 0313-D420 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 外壳契约加入栏按钮分组、顺序和种类色，重新生成插槽出处 |
| 0313-D1000 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 更新栏布局来源提供画布标识后的三个插槽行号 |
| 0313-D1001 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 更新种类登记新卡命令后的画布插槽来源行号 |
| 0321-D1102 | `pnpm-lock.yaml` | 浏览器页签组件包的依赖锁 |
| 0321-D1102 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：登记浏览器页签组件包 |
| 0321-D1102 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：登记浏览器页签组件包 |
| 0321-D1102 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：浏览器页签组件包的正文 BrowserTab |
| 0321-D1102 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成：登记浏览器页签组件包 |
| 0311-P5 | `pnpm-lock.yaml` | 0310 画布补声明 typescript，vite-tsconfig-paths 的对等依赖回到 6.0.3 |
| 0311-D2 | `pnpm-lock.yaml` | 桌面宿主链接 0311 的六个工作区包 |
| 0311-P10 | `pnpm-lock.yaml` | Paseo 六个包从 0.21.4 换到 0.22.2，第三方依赖不变 |
| 0321-D1145 | `pnpm-lock.yaml` | 目录树、文件两个组件包的依赖锁 |
| 0321-D1145 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：两个组件包，和 DSH 目录树、文件预览的 sidebar 配置 |
| 0311-D23 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：Claude 模块的配置，Paseo 运行时按提供方配置 |
| 0311-D24 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：Claude 模块的供应商配置 |
| 0311-D25 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：Paseo 适配和运行时的默认值 |
| 0311-D140 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：Codex 模块的配置 |
| 0311-D141 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：Codex 模块的供应商配置 |
| 0311-D142 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：Codex 供应商只许 HTTPS 的说明 |
| 0311-D144 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：并进的第 3 版里 agent-directory 依赖凭据库、Paseo 适配依赖会话资源 |
| 0321-D1145 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：两个组件包，和 DSH 目录树、文件预览的 sidebar 配置 |
| 0311-D23 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：Claude 模块的配置，Paseo 运行时按提供方配置 |
| 0311-D24 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：Claude 模块的供应商配置 |
| 0311-D25 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：Paseo 适配和运行时的默认值 |
| 0311-D140 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：Codex 模块的配置 |
| 0311-D141 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：Codex 模块的供应商配置 |
| 0311-D142 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：Codex 供应商只许 HTTPS 的说明 |
| 0311-D144 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：并进的第 3 版里 agent-directory 依赖凭据库、Paseo 适配依赖会话资源 |
| 0321-D1145 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：两个组件的正文，预览渲染器的插槽改成全局范围 |
| 0321-D1145 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成：登记两个组件包，标明目录树包支持配置 |
| 0311-D23 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成：登记 Claude 模块 |
| 0311-D140 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成：登记 Codex 模块 |
| 0321-D1149 | `pnpm-lock.yaml` | 终端控制器、文件服务正式依赖会话包 |
| 0311-D23 | `pnpm-lock.yaml` | Claude 模块的导入项，第三方依赖不变 |
| 0311-D24 | `pnpm-lock.yaml` | Claude 模块依赖凭据库和配置校验 |
| 0311-D25 | `pnpm-lock.yaml` | 主机身份包依赖协议和目录，Paseo 适配依赖配置校验 |
| 0311-D140 | `pnpm-lock.yaml` | Codex 模块的导入项；smol-toml 仓库里已有，第三方依赖不变 |
| 0311-D141 | `pnpm-lock.yaml` | Codex 模块依赖凭据库，第三方依赖不变 |
| 0311-D143 | `pnpm-lock.yaml` | Codex 模块依赖 agent-directory 的解析件，第三方依赖不变 |
| 0311-D28 | `pnpm-lock.yaml` | 守护进程插件的类型包、主机包引协议和目录改成 `workspace:~` |
| 0311-D35 | `pnpm-lock.yaml` | agent 目录读技能说明用 yaml、存 MCP 密钥用凭据库，Claude 模块和 Paseo 适配引目录包 |
| 0321-D1152 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 重新生成，跟上源码位置 |
| 0321-D1204 | `pnpm-lock.yaml` | 目录树虚拟列表、图标包的依赖锁 |
| 0311-D36 | `docs/config-catalog.md` | 由 gen-config-catalog 重新生成：agent 目录注入凭据库，Paseo 适配注入会话带的扩展 |
| 0311-D36 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 重新生成：agent 目录注入凭据库，Paseo 适配注入会话带的扩展 |
| 0321-D1204 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：去掉 maxEntries，加 showHidden |
| 0321-D1204 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：去掉 maxEntries，加 showHidden |
| 0321-D1204 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：文件图标设置行和目录树的位置 |
| 0321-D1204 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog 生成：文件系统两个新方法、逐页的 list |
| 0321-D1207 | `pnpm-lock.yaml` | 目录树组件用快捷键、外壳和工作区文件包的依赖锁 |
| 0311-D86 | `pnpm-lock.yaml` | 本地 CLI 对话包和引用它的四个包的依赖锁 |
| 0311-D86 | `docs/config-catalog.md` | 由 gen-config-catalog 生成：本地 CLI 对话包 |
| 0311-D86 | `docs/config-catalog.zh.md` | 由 gen-config-catalog 生成：本地 CLI 对话包 |
| 0311-D86 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 由 gen-plugin-packages 生成：本地 CLI 对话包 |
| 0311-D89 | `pnpm-lock.yaml` | 本地 CLI 对话包使用错误消息工具 |
| 0311-P87 | `pnpm-lock.yaml` | 本地 CLI 对话包画提示行要用的界面依赖 |
| 0311-P93 | `pnpm-lock.yaml` | 本地 CLI 对话包的工具依赖改为开发依赖 |
| 0311-D95 | `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` | 由 gen-cordis-inspect-catalog 生成：会话来源、草稿发送者、批准和提问服务 |
| 0311-D95 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：本地 CLI 对话的提示行和送达提示条 |
| 0321-D1212 | `pnpm-lock.yaml` | 目录树组件的后端依赖锁 |
| 0321-D1215 | `pnpm-lock.yaml` | 目录树组件的后端用写锁认中断的拷贝 |
| 0321-D1218 | `docs/config-catalog.md` | 写文件服务进目录 |
| 0321-D1218 | `docs/config-catalog.zh.md` | 写文件服务进目录 |
| 0321-D1218 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 写文件服务进目录 |
| 0321-D1218 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 写文件服务进目录 |
| 0321-D1218 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 写文件服务进目录 |
| 0321-D1218 | `pnpm-lock.yaml` | 目录树组件的 zod 归到依赖 |
| 0311-D102 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：本地 CLI 对话的提示条改名 |
| 0311-D102 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-api 生成：命令别名和可省的输入 |
| 0311-P95 | `pnpm-lock.yaml` | 本地 CLI 对话包用到的 Agent 类型和会话状态表 |
| 0311-P132 | `pnpm-lock.yaml` | agent-codex 加开发依赖 node-pty，真 codex 用例在伪终端里起 Codex 终端界面 |
| 0311-P100 | `pnpm-lock.yaml` | chat-agent-sessions 加 dsh-attachment 依赖 |
| 0311-P101 | `pnpm-lock.yaml` | chat-agent-sessions 加设置、工作区界面的依赖 |
| 0311-D109 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：别处的会话、输入框、批准卡的说明变了 |
| 0321-D1220 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 写文件服务的说明重新生成 |
| 0311-D112 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成 |
| 0311-P108 | `pnpm-lock.yaml` | chat-agent-sessions 加界面框架的开发依赖 |
| 0311-D113 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成 |
| 0311-P109 | `pnpm-lock.yaml` | component-editor 加右键菜单的开发依赖 |
| 0321-D1225 | `docs/config-catalog.md` | 目录树组件的新配置项 |
| 0321-D1225 | `docs/config-catalog.zh.md` | 目录树组件的新配置项 |
| 0321-D1225 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 写文件服务的新接口 |
| 0321-D1225 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 写文件服务的新接口 |
| 0321-D1228 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 写文件服务的接口变了 |
| 0321-D1232 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 文件的 Git 状态、简介和查找的新类型进目录，生成的 |
| 0321-D1232 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 文件的 Git 状态、简介和查找的新类型进目录，生成的 |
| 0321-D1232 | `pnpm-lock.yaml` | 拼音库挪到共用的文本搜索包，生成的 |
| 0321-D1233 | `pnpm-lock.yaml` | 子进程包在文件组件里换成开发依赖，生成的 |
| 0321-D1236 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | `isListedAnew` 进接口目录，生成的 |
| 0322-D31 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 撤回 `original` 后重新生成 |
| 0311-P112 | `pnpm-lock.yaml` | chat-agent-sessions 加工具视图的开发依赖 |
| 0311-P114 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：派子 agent 那一行登记进工具视图 |
| 0311-P114 | `pnpm-lock.yaml` | chat-agent-sessions 加图标包的开发依赖 |
| 0311-D115 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成 |
| 0321-D1239 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 从废纸篓放回时告诉名字，进接口目录，生成的 |
| 0323-P1 | `pnpm-lock.yaml` | component-chat-tree 加 chat-composer-model 的开发依赖 |
| 0323-P2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：对话卡两处登记的行号变了 |
| 0323-P3 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：对话卡登记的行号变了 |
| 0323-D4 | `scripts/gen-cordis-catalog.ts` | 登记搜索流和整树监听的类型归哪篇说明 |
| 0323-D4 | `docs/config-catalog.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：搜索改成流、整树监听、搜索的新配置项 |
| 0323-D4 | `docs/config-catalog.zh.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：搜索改成流、整树监听、搜索的新配置项 |
| 0323-D4 | `docs/subsystems/filesystem.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：搜索改成流、整树监听、搜索的新配置项 |
| 0323-D4 | `docs/subsystems/filesystem.zh.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：搜索改成流、整树监听、搜索的新配置项 |
| 0323-D4 | `docs/subsystems/workspace.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：搜索改成流、整树监听、搜索的新配置项 |
| 0323-D4 | `docs/subsystems/workspace.zh.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：搜索改成流、整树监听、搜索的新配置项 |
| 0323-D4 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog 生成 |
| 0323-D4 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：目录树插槽的输入多了搜索结果一项 |
| 0323-D9 | `docs/config-catalog.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：清单一帧带是否截断，搜索请求带次序，兜底间隔改名 |
| 0323-D9 | `docs/config-catalog.zh.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：清单一帧带是否截断，搜索请求带次序，兜底间隔改名 |
| 0323-D9 | `docs/subsystems/filesystem.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：清单一帧带是否截断，搜索请求带次序，兜底间隔改名 |
| 0323-D9 | `docs/subsystems/filesystem.zh.md` | 由 gen-cordis-catalog、gen-config-catalog 生成：清单一帧带是否截断，搜索请求带次序，兜底间隔改名 |
| 0323-D9 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog、gen-client-catalog 生成 |
| 0323-D12 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog、gen-client-catalog 生成：搜索请求改成 isByName |
| 0323-D20 | `docs/config-catalog.md` | Claude 供应商的启动命令、自选模型、默认强度、禁用工具和默认供应商 |
| 0323-D20 | `docs/config-catalog.zh.md` | Claude 供应商的启动命令、自选模型、默认强度、禁用工具和默认供应商 |
| 0323-P4 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：选工作区的新口子、对话卡登记的行号 |
| 0323-P5 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：对话卡登记的行号变了 |
| 0323-P6 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：对话卡登记的行号变了 |
| 0323-P7 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：锁输入框的类型、对话卡登记的行号变了 |
| 0326-P1 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：对话卡登记的行号变了 |
| 1225-switch-D1 | `pnpm-lock.yaml` | Paseo server 0.22.2 不再打补丁的解析 |
| 0326-D1 | `pnpm-lock.yaml` | tsdown 0.22.2 带补丁的解析 |
| 0327-D21 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog 生成：列目录和监听带目录版本 |
| 0327-D21 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 由 gen-client-catalog 生成：目录树正在列的状态改了 |
| 0327-D1 | `docs/config-catalog.md` | 重新生成：去掉反馈界面包、命令和它们的依赖 |
| 0327-D1 | `docs/config-catalog.zh.md` | 重新生成：去掉反馈界面包、命令和它们的依赖 |
| 0327-D1 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：去掉反馈界面包、命令和它们的依赖 |
| 0327-D1 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：去掉反馈界面包、命令和它们的依赖 |
| 0327-D1 | `pnpm-lock.yaml` | 重新生成：去掉反馈界面包、命令和它们的依赖 |
| 0327-A3 | `pnpm-lock.yaml` | 权限服务和审批测试依赖 |
| 0327-L1 | `pnpm-lock.yaml` | 文件卡接收对话的文件联动，转交行号 |
| 0327-L2 | `pnpm-lock.yaml` | 浏览器卡接收对话网页和浏览器导航参数 |
| 0327-L3 | `pnpm-lock.yaml` | 对话用工作区文件服务核实目录，目录树接收文件夹联动 |
| 0327-L4 | `pnpm-lock.yaml` | 终端接收命令联动，使用命令行菜单契约 |
| 0327-L5 | `pnpm-lock.yaml` | 会话计划交给画布中的计划阅读器 |
| 0327-L31 | `pnpm-lock.yaml` | 目录代理会话按登记目录检查文件与目录 |
| 0327-DL7 | `docs/subsystems/workspace.md` | 重新生成：createInDirectory 的说明 |
| 0327-DL7 | `docs/subsystems/workspace.zh.md` | 重新生成：createInDirectory 的说明 |
| 0327-DL7 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成：prefill 与 atPrompt |
| 0327-D22 | `pnpm-lock.yaml` | 桌面包加 selfsigned 开发依赖 |
| 0328-T2 | `pnpm-lock.yaml` | 目录树依赖终端的契约 |
| 0328-T3 | `pnpm-lock.yaml` | 目录树依赖对话选择器、引用的写法 |
| 0328-T4 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：insertInDirectory、lightDrop、目录树的新方法 |
| 0328-T4 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成：insertInDirectory、lightDrop、目录树的新方法 |
| 0328-T5 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成：editingCommand |
| 0327-L12 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：计划页签登记和各登记处的行号 |
| 0328-H2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：各登记处的行号 |
| 0328-H2 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成：takeBackQueued 与 restage |
| 0328-H5 | `pnpm-lock.yaml` | 对话接入包加改动文件卡的开发依赖 |
| 0328-M2 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 由 gen-cordis-catalog 生成：几组合到一起后的接口 |
| 0328-F6 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：对话里显示一小段文件的插槽 |
| 0329-K2 | `docs/config-catalog.md` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `docs/config-catalog.zh.md` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 接入对话卡片包 @openatelier/chat-cards |
| 0329-K2 | `pnpm-lock.yaml` | 接入对话卡片包 @openatelier/chat-cards |
| 1226-queue | `pnpm-lock.yaml` | 重新生成：对话插件存自己的设置，文件上传包不再用 dsh-llm |
| 1226-queue | `docs/config-catalog.md` | 重新生成：对话插件的设置项 |
| 1226-queue | `docs/config-catalog.zh.md` | 重新生成：对话插件的设置项 |
| 1226-queue | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：设置页里给别的插件加卡片的插槽、排队条由对话插件画 |
| 1226-queue | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：对话插件有了设置项 |
| 0329-H6 | `pnpm-lock.yaml` | 改动文件包去掉不再用的两个依赖 |
| 0329-H6 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：去掉审阅页的登记和插槽 |
| 0329-F5 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：谁来画对话里引用的文字 |
| 0329-M2 | `pnpm-lock.yaml` | 声明用到的 dsh-llm、ui-session 类型 |
| 0329-M2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：文件动作的参数单独成类型 |
| 0329-M2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：目标组件的说明 |
| 0330-D2 | `docs/config-catalog.md` | 重新生成：去掉旧选择器的配置 |
| 0330-D2 | `docs/config-catalog.zh.md` | 重新生成：去掉旧选择器的配置 |
| 0330-D2 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成：去掉目录选择，加上 filePlaces |
| 0330-D2 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：去掉旧选择器的包 |
| 0330-D2 | `pnpm-lock.yaml` | 去掉旧选择器的依赖，加上 @openatelier/file-picker |
| 0330-D3 | `docs/config-catalog.md` | 重新生成：Claude 启动参数的说明 |
| 0330-D3 | `docs/config-catalog.zh.md` | 重新生成：Claude 启动参数的说明 |
| 0330-D3 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：选附件、filePlaces.fileTarget |
| 0330-D3 | `packages/extensions/cordis-host-runner/src/api-catalog.ts` | 重新生成：选附件、filePlaces.fileTarget |
| 0330-D3 | `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` | 重新生成：加上 @openatelier/file-picker |
| 0330-D3 | `pnpm-lock.yaml` | 对话包加 @openatelier/file-picker 的类型依赖 |
| 0330-D6 | `pnpm-lock.yaml` | 分享包的测试加文件编辑器插件的开发依赖 |

| 0329-K6 | `pnpm-lock.yaml` | 对话卡使用会话服务读取工作目录中的报告、代码行和图片 |

| 0329-R4 | `pnpm-lock.yaml` | 请求卡连到托管服务，确认合并交给外壳 |
| 1224-plugins-D2 | `docs/config-catalog.md` | 重新生成：界面插件页的配置 |
| 1224-plugins-D2 | `docs/config-catalog.zh.md` | 重新生成：界面插件页的配置 |
| 1224-plugins-D2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：设置页底行的插槽 |
| 1225-talk-D2 | `docs/config-catalog.md` | 重新生成：目录配置记着移除的提供方叫什么 |
| 1225-talk-D2 | `docs/config-catalog.zh.md` | 重新生成：目录配置记着移除的提供方叫什么 |
| 1224-models-D2 | `docs/config-catalog.md` | 重新生成：agent 的提供方配置 |
| 1224-models-D2 | `docs/config-catalog.zh.md` | 重新生成：agent 的提供方配置 |
| 1224-models-D2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：模型与 CLI 页接手后的设置插槽 |
| 1224-market-D2 | `docs/config-catalog.md` | 重新生成：agent 市场页的配置 |
| 1224-market-D2 | `docs/config-catalog.zh.md` | 重新生成：agent 市场页的配置 |
| 1224-market-D2 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：agent 市场页接手后的设置插槽 |
| 1225-usage-D4 | `tsconfig.base.json` | 用量统计包多了页面这一半：加它的 `client`、`types` 源码路径 |
| 1225-usage-D4 | `tsconfig.host.json` | 用量统计包的后台一半单独编 |
| 1225-usage-D4 | `tsconfig.client.json` | 引用量统计包的页面一半 |
| 1225-usage-D4 | `pnpm-lock.yaml` | 用量统计包的页面依赖 |
| 1225-usage-D4 | `scripts/gen-cordis-catalog.ts` | 登记后台服务 `oaUsage` 归哪份说明 |
| 1225-usage-D5 | `docs/config-catalog.md` | 重新生成：用量统计页的单价、订阅、写哪种钱 |
| 1225-usage-D5 | `docs/config-catalog.zh.md` | 重新生成：用量统计页的单价、订阅、写哪种钱 |
| 1225-usage-D5 | `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` | 重新生成：用量统计页接手后的设置插槽 |
| 1225-models-D2 | `docs/config-catalog.md` | 重新生成：Codex 按命令启动 |
| 1225-models-D2 | `docs/config-catalog.zh.md` | 重新生成：Codex 按命令启动 |
| 1225-models-D4 | `docs/config-catalog.md` | 重新生成：私有守护进程的提供方能再加型号 |
| 1225-models-D4 | `docs/config-catalog.zh.md` | 重新生成：私有守护进程的提供方能再加型号 |
| 1226-reclaude-D1 | `docs/config-catalog.md` | 重新生成：有自己命令的供应商各算一个提供方，不再有独立的 reclaude |
| 1226-reclaude-D1 | `docs/config-catalog.zh.md` | 重新生成：有自己命令的供应商各算一个提供方，不再有独立的 reclaude |
| 1226-login-D1 | `pnpm-lock.yaml` | 模型与 CLI 页、内嵌对话、打开桥各少一个依赖：去登录的按钮没了 |
| 1228-attachments | `pnpm-lock.yaml` | 对话输入框使用 Turndown 和 turndown-plugin-gfm 1.0.2 保留网页链接和表格 |
| 1227-keyhint-D1 | `pnpm-lock.yaml` | 内嵌对话使用已有快捷键服务按平台显示按键提示 |

## 迁走

| 来源路径 | 迁法 | 去向 | 基线 | 拷了哪些文件 | 变更号 |
|---|---|---|---|---|---|
| `packages/client/ui-layout/src/client/theme-presenter.ts` | 重写接手 | `@openatelier/shell` | `05d72686` | `packages/client/ui-layout/src/client/theme-presenter.ts` | 0310-D6 |
| `packages/client/ui-sidebar-terminal/src` | 局部迁出 | `@openatelier/component-terminal` | `5cbf6b8d` | packages/client/ui-sidebar-terminal/src/client/terminal.tsx, packages/client/ui-sidebar-terminal/src/client/terminal-theme.ts, packages/client/ui-sidebar-terminal/src/client/terminal-cursor.ts, packages/client/ui-sidebar-terminal/src/client/terminal-ime.ts | 0321-D1083 |
| `packages/client/ui-sidebar-browser/src` | 局部迁出 | `@openatelier/component-browser` | `5cbf6b8d` | packages/client/ui-sidebar-browser/src/client/locales.ts, packages/client/ui-sidebar-browser/src/client/pages.ts, packages/client/ui-sidebar-browser/src/client/browser/BrowserFrame.ts, packages/client/ui-sidebar-browser/src/client/browser/BrowserNavigation.ts, packages/client/ui-sidebar-browser/src/client/browser/BrowserPage.ts, packages/client/ui-sidebar-browser/src/client/browser/BrowserPersistence.ts, packages/client/ui-sidebar-browser/src/client/browser/IframeImpl.ts, packages/client/ui-sidebar-browser/src/client/browser/url.ts, packages/client/ui-sidebar-browser/src/client/electron/ElectronWebViewImpl.ts, packages/client/ui-sidebar-browser/src/client/electron/ElectronWebviewPresentation.ts, packages/client/ui-sidebar-browser/src/client/electron/pages.ts, packages/client/ui-sidebar-browser/src/client/view/BrowserBody.tsx, packages/client/ui-sidebar-browser/src/client/view/BrowserPresentation.ts, packages/client/ui-sidebar-browser/src/client/view/IframePresentation.ts | 0321-D1101 |

## 暂缓（没改）

| 变更号 | 路径 | 用途 |
|---|---|---|
| 0307-C1 | `apps/desktop-publisher/src/desktop-publish-targets.ts` | 上游发布目标，发布前重写 |
| 0307-C1 | `scripts/cua-helper/build-inputs.ts` | 上游构建输入，发布前重写 |
| 0307-C1 | `scripts/cua-helper/select-artifact.ts` | 上游构建产物选择，发布前重写 |
| 0307-D4 | `apps/desktop/src/command-management.ts` | 保留未使用的 dsh 命令管理器与 cliCommand 词条，第 11 期随 oa 命令重写 |
| 0307-D4 | `apps/desktop/src/command-manager-entry.ts` | 保留未使用的 dsh 命令管理器与 cliCommand 词条，第 11 期随 oa 命令重写 |
| 0307-D4 | `apps/desktop/src/locale.ts` | 保留未使用的 dsh 命令管理器与 cliCommand 词条，第 11 期随 oa 命令重写 |
| 0313-D107 | `packages/client/connection/src/client/rpc.ts` | 每笔远程调用是一个没带 keepalive 的 fetch POST，关窗口那一刻正在发的写入可能被浏览器掐掉；接远程主机时一起做，给 fetch 加 keepalive |
