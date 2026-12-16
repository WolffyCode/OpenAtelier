# DeepSeek Harness changes

上次合入的 DSH 提交：`5cbf6b8d614020bb10f4c1343b0f26c61a40767f`

桌面图标取自 OpenAtelier `961b77f1` 的 `apps/desktop/icons`。

## 口子

| 变更号 | 路径 | 用途 |
|---|---|---|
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
| 0311-D1 | `packages/workspace/workspace/src/index.ts` | 工作区注册表提供活动登记表并导出类型 |
| 0311-D1 | `packages/workspace/workspace/tests/interruptible-activity.spec.ts` | 验证登记变化、逆序停止、截止、解冻重试和销毁确认的代次隔离 |
| 0311-D1 | `packages/workspace/workspace/README.md` | 说明活动登记、复查、解冻重试、销毁确认和关停截止 |
| 0311-D1 | `packages/workspace/workspace/README.zh.md` | 说明活动登记、复查、解冻重试、销毁确认和关停截止 |
| 0311-D1 | `packages/workspace/workspace/README.i18n.yaml` | 同步登记和销毁责任移交的双语记录 |
| 0311-D1 | `apps/desktop-host/src/update-tasks.ts` | 按时限冻结复查，拒绝忙、未知或失效的锁，解锁失败后仅在全部恢复或确认销毁时恢复准入 |
| 0311-D1 | `apps/desktop-host/src/quit-inspection.ts` | 限时检查可打断活动，同一份会话清单核对提醒 |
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

## 定制

| 变更号 | 路径 | 用途 |
|---|---|---|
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
| 0307-VI | `apps/desktop/scripts/smoke-runtime.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0307-VI | `apps/desktop/src/host-process.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0307-VI | `apps/desktop/tests/smoke-network.spec.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0307-VI | `apps/desktop/tests/smoke-runtime.spec.ts` | 逐个核验打包 Host 的隔离环境、网络自检与退出记录 |
| 0308-C1 | `packages/client/ui-chat/src/client/chat/MessageItem.tsx` | 无凭据发送时按错误码显示行内提示，保留错误码 |
| 0308-C1 | `packages/client/ui-chat/src/client/locale.ts` | 八种语言说明如何在设置中配置提供商或选择已有模型 |
| 0308-C1 | `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | 验证缺凭据提示、错误码及无弹窗 |
| 0309-C1 | `apps/desktop/scripts/package-target.ts` | 用身份包的产品版本生成构建号、产物名和完成记录，仍检查 DSH 清单一致性 |
| 0309-C1 | `apps/desktop/scripts/desktop-build-version.mjs` | 说明产品版本和运行时版本的来源 |
| 0309-C1 | `apps/desktop/scripts/electron-builder-config.mjs` | ASAR 和 macOS 应用使用产品构建号，运行时校验仍用 DSH 版本 |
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
| 0309-C1 | `apps/desktop/tests/smoke-runtime.spec.ts` | 验证冒烟对 Host 产品版本的检查 |
| 0309-C1 | `apps/desktop/tests/welcome-startup.spec.ts` | 欢迎窗口测试注入应用版本 |
| 0310-D7 | `tsconfig.base.json` | 我们的新包按导出子路径加编译路径 |
| 0310-D7 | `tsconfig.host.json` | 两面共用的 agent-contracts 进根 Host 项目 |
| 0310-D7 | `scripts/verify-package-readme-model-experience.ts` | 登记 agent-contracts 包说明的模型体验 |
| 0311-D3 | `pnpm-workspace.yaml` | 放行同版 Paseo 六包，仅排除 0.3.326 的 Claude SDK 平台依赖，按父包版本限定 DSH 可选 peer，防止模型、测试和文档站跟随 Paseo 改版 |
| 0311-D3 | `tsconfig.base.json` | 登记协议的公共、Host 子路径、四个 Host 包源码入口与目录远程游标请求类型 |
| 0311-D3 | `tsconfig.host.json` | 将目录、两家提供方、私有运行时及 0311 共用测试替身纳入 Host 编译 |
| 0311-D3 | `scripts/verify-package-readme-model-experience.ts` | 登记五包的模型体验说明归属 |
| 0311-D3 | `tsconfig.client.json` | 客户端挂载目录描述符时引用公共协议工程 |
| 0311-D3 | `scripts/gen-cordis-catalog.ts` | 为目录的七个私有服务登记文档归属，公开服务目录保持原边界 |
| 0311-D3 | `scripts/gen-cordis-catalog-partition.spec.ts` | 逐项检查七个私有服务的说明和漏登报错 |

## 删除

| 变更号 | 路径 | 用途 |
|---|---|---|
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

## 生成物

| 变更号 | 路径 | 来源 |
|---|---|---|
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
| 0310-P1 | `pnpm-lock.yaml` | agent 协议标识私有包 |
| 0310-P1 | `docs/config-catalog.md` | agent 协议标识私有包的源入口 |
| 0310-P1 | `docs/config-catalog.zh.md` | agent 协议标识私有包的源入口 |
| 0311-P1 | `pnpm-lock.yaml` | 五个私有包的依赖、ACP 类型和 Paseo 发布包 |
| 0311-P1 | `docs/config-catalog.md` | 目录、两家提供方和私有运行时的源入口，私有运行时的部署配置 |
| 0311-P1 | `docs/config-catalog.zh.md` | 目录、两家提供方和私有运行时的源入口，私有运行时的部署配置 |
| 0311-D3 | `pnpm-lock.yaml` | 排除 Claude SDK 0.3.326 平台包，恢复模型适配和 OAR 的 MCP SDK 1.31.0、ws 8.21.3，测试的 yaml 2.9.0 及文档站不加载 qrcode 的解析 |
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

## 暂缓（没改）

| 变更号 | 路径 | 用途 |
|---|---|---|
| 0307-C1 | `apps/desktop-publisher/src/desktop-publish-targets.ts` | 上游发布目标，发布前重写 |
| 0307-C1 | `scripts/cua-helper/build-inputs.ts` | 上游构建输入，发布前重写 |
| 0307-C1 | `scripts/cua-helper/select-artifact.ts` | 上游构建产物选择，发布前重写 |
| 0307-D4 | `apps/desktop/src/command-management.ts` | 保留未使用的 dsh 命令管理器与 cliCommand 词条，第 11 期随 oa 命令重写 |
| 0307-D4 | `apps/desktop/src/command-manager-entry.ts` | 保留未使用的 dsh 命令管理器与 cliCommand 词条，第 11 期随 oa 命令重写 |
| 0307-D4 | `apps/desktop/src/locale.ts` | 保留未使用的 dsh 命令管理器与 cliCommand 词条，第 11 期随 oa 命令重写 |
