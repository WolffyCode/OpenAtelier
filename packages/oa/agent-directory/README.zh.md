---
description: "OpenAtelier agent 目录。"
kind: "package-reference"
---

# @openatelier/agent-directory

[English](README.md) | 中文

## 概述

Host 列出配置里的 agent，分配会话引用，把会话操作交给拥有该会话的提供方。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

部署时通过 `ctx.oaHostSource` 提供本地主机身份，同时注入工作区注册表、凭据库和 Typert。用 `OA_DATA_ROOT` 指定桌面应用的私有数据根目录。

配置项 `agents` 按顺序写明用户能选哪些 agent，每项有标识、名字和图标。提供方登记只说明它能跑其中哪几个：没有提供方的列为 `not-connected`，配置里没有的登记不生效。配置项 `standings` 按标识写明用户停用或移除了哪些，改了马上生效：`off` 的带 `unlisted`，不能用来新建会话，已有的会话照常；`removed` 的带 `removed`，它的会话只能看、归档、换一个 agent 接着聊。配置项 `formerSuppliers` 按 agent 和标识记着用户移除的连接叫什么，随各自的 agent 一起说出来，会话还能说出自己原来用的是哪一家。没有提供方时，会话仍留在索引里，可以看到但没有可用操作。两种情况 `problem` 都写明原因。

Host 通过 `ctx.oaAgentDirectory` 汇集服务。提供方在 `ctx.oaProviderRegistry` 登记，调用 `ctx.effect(() => ctx.oaProviderRegistry.register(provider))`。

客户端挂载 `@openatelier/agent-directory/remote`，通过 `ctx.oaAgentCatalog` 查找 agent，通过 `ctx.oaSessionIndex` 读取会话摘要和操作会话，通过 `ctx.oaConversation` 新建会话和使用公共正文。`ctx.oaAgentExtensions` 管理会话带的 agent 插件、MCP 服务器和全局说明。`ctx.oaAgentRoles` 管理 agent 角色，以及哪个 CLI、模型提供方、目录先用哪个。后台经 `ctx.oaRoleLibrary` 读它们，由 `@openatelier/agent-directory/role-choice` 判断先用谁。提供方经 `ctx.oaSessionResources` 查会话带了什么。`@openatelier/agent-directory/parsing` 读形状不定的设置文件，`@openatelier/agent-directory/plugin-package` 读插件包。

<a id="understand-the-implementation"></a>
## 理解实现

一个会话是谁开的，以提供方说的为准（`nativeParent`）。目录在索引里找到那个会话，不管先听说哪一个，也不管它归哪个提供方；提供方不再说有上级时，就解除关系。脱离交给提供方做，不为此停下任何东西。提供方归档一个会话时，可能把它下面的一起归档；这样的会话带 `isArchivedAlong`；恢复上面那个时，同一时间归档的（`archivedAt`）一起恢复，让它脱离时它自己也恢复。对话里的一行用提供方的编号提到别的 agent，目录换成它们的会话。

目录在创建或发送前先将操作预留记录写入磁盘。重试时必须使用同一个操作号和相同输入。索引在 `oa/contract` 下保存会话摘要、绑定、输入摘要和回执。发送回执丢失时，投递状态保持未知，直到在对话中核对到同一消息。关闭订阅不会重发提示词。

消息可以带上去处（`to`），对话随它换到同一守护进程里的另一家 agent 或供应商。会话编号不变，绑定搬到新的提供方，打开的窗口从新的提供方拿到新的基线。每换一次多一段，所以旧的一家迟到的消息认得出来，不会把绑定拉回去。这样的消息不插进正在跑的一轮，只能带着去处在 agent 守护进程的队列里等，轮到它时才换。目录自己不存队列，只转达发送、撤回（`withdraw`）和提前发送（`promote`）。用量一次读一段（`usage.calls`）：旧的一段由它自己那家 agent 读，要用的会话编号和存放的地方记在索引里，不给界面。

同一会话串行发送到回执落盘。投递结果未知时，即使提供方重新登记或 Host 重启，其他操作也会收到 `oa/busy`。调用方用相同操作号和输入明确重试时，目录把原消息标识交给提供方查回执。目录不自动重发。`reconcile` 只问提供方、不重发：到了的确认，没到的删掉记录、放开会话，可能还在路上的仍是未知。Paseo 首次发送返回 `busy` 表示预检拒绝，目录撤回预留，允许原操作重试或执行新操作。重交时遇到 `busy` 仍返回未知，其他预检拒绝将原错误码返回调用方，均保留原未决记录。匹配的用户消息或回执可以确认投递，即使此前记过失败。

各提供方独立等待首帧。慢来源的 agent 显示加载中，缓存会话暂时不可达，恢复后更新。创建会等待发现结束。会话流中缺少认领标识的记录不能建立绑定。提供方注销时，正在读取的正文流以 `oa/offline` 结束。

后台插件用 `usage.calls` 读一个对话的模型调用，从上次读到的标记接着读。目录只把请求转给 provider，自己什么都不留。

会话在目录的真实路径里启动，之后链接再指到哪都不影响。启动前不问目录的事：目录自带的 hooks 和 MCP 服务器由 agent 直接运行，和在它自己的终端里一样。会话附加的每个目录也一样；只是根目录、主目录和主目录的上级一律不收，否则 agent 就拿到了用户的一切。

`image` 给出对话里出现过的图片的内容，消息、回复和队列里的都算。目录在转发帧时记下它们的地址，只读这些地址，而且内容确实是图片才给。队列给出的图片链接可以原样再发一次。

agent 只从 Host 自己的拷贝加载插件，拷贝放在数据根目录的 `oa/plugins` 下（`src/plugin-copies.ts`）。添加之前先把包拷到一边，读给用户看。清单列出 agent 会从包里运行的所有东西：hooks、MCP 服务器、语言服务器、监视命令、命令和技能正文里的命令、`bin/` 下的程序，以及命令或技能可以不问就用的工具。每一项都写明按名字交给它哪些值、哪些 agent 环境变量会放进这些值，名字像密钥的另外标出。会话所用供应商的密钥就在这份环境里，插件运行的任何东西都读得到。添加时要交回所见内容的指纹，它涵盖每个文件，留下的就是这份拷贝。之后原目录怎么变都不影响会话，只告诉用户那里有新内容；重新添加时再过一遍清单，才换掉拷贝。下列包不收：读不全、有链接指到包外、超过 20,000 个文件或 200 MB、和已有插件重名。包顶层的 `.git` 不拷。没人用的拷贝，在第一次发现没人用的一天以后，由 Host 启动时清掉，因为 agent 可能比 Host 多活一阵。原目录有没有新内容，只在读者开始跟随时查一次。

用户添加的东西一开始都是停用的。单个的 skills 是带 `SKILL.md` 的文件夹，照包的同一套规矩拷到 `oa/skills/<名字>`。还没有提供方把它交给 agent，以后接了的会设上 `inputs.skills`。包可以用 `.claude-plugin/plugin.json` 或 `.codex-plugin/plugin.json` 说明自己。从市场拉取的一方，经后台服务 `ctx.oaExtensionLibrary` 把包、skills、服务器交过来，条目里留着它从哪来。新版本要是会运行、连接或放行别的东西，就不收，连同指纹一起退回。MCP 服务器缺着它要的值时，不交给任何 agent，直到 `fillMcpServer` 填上。

会话可以接着另一个会话聊（`origin`）。接自己这家的，那个会话要有 `fork`；接别家的，这家要有 `carry-in`；索引记着新会话从哪来。之前的对话由提供方存在 `oa/earlier` 下，等第一条消息带走（`EarlierConversations`）。建会话被拒、会话没了时就删；Host 上次运行留下的，在提供方列出会话时清掉。agent 在别处开的会话由提供方列出，接手和建会话走同一条路，同样按操作号重试。

停用的插件或 MCP 服务器不能选给会话，之前带着它建的会话，下次启动 agent 时也不再带上；正在跑的 agent 保留到那时为止。全局说明在每个会话里都用 agent 启动那一刻的内容。

agent 角色是一整套有名字的系统提示词、skills、MCP 服务器和插件（`src/roles.ts`）。总有一个是默认的，它不能移除，要先换成别的。软件自带一个，用户保存它之前，它的文字带着界面的每种语言（`src/first-role.ts`）。从 Host 移除的东西，同一次写入就从每个角色里去掉。还没有 agent 收得到角色，所以改角色不影响会话。

这些设置和角色存在 `oa/contract/extensions.json`，MCP 服务器的密钥只存在凭据库。`ExtensionState` 给出每份拷贝的绝对路径（`directory`），并在 `places` 里给出拷贝放进哪些目录、这个文件在哪，客户端不用自己拼路径。新会话定下自己带的标识：用户选的，或者启用着而且这家 agent 收得了的全部。提供方保存标识，每次起 agent 之前再问它们现在代表什么。

重试尚未确认的创建时，Host 向原安装实例重新请求会话基线。之后收到匹配预留号的会话时，实际绑定取代先前的创建失败。取消操作表示结果尚未确认。处理拒绝原因后，先用同一操作号和相同输入重试。若目录原样重放确定失败，再换新操作号。正文和标题保留原文的空白，拒绝纯空白与空字符。

未知提供方错误和索引写盘失败的原因保留在 Host，诊断只记录提供方、操作和错误类别。注销时的预期中止不记日志。

提供方实现 `configure` 时，Host 先将实际绑定以 `bound` 阶段落盘，再设置模型和模式。提前到达的基线只能确认身份。Host 核实返回的身份和请求的选择后才发布就绪会话。设置失败保留绑定，错误带有 `stage: 'configure'` 和 `retryable: true`。重启后也可以用同一操作号继续设置，不重复创建。只有确定未创建会话的拒绝结果才写入创建失败缓存。

<a id="model-experience"></a>
## 模型体验

无，目录分派用户请求，不组装模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 协议先于实现。没有对应能力的方法和字段返回 `oa/unsupported`。
- Host 用 `writerWaitMs` 限制等待旧写者释放锁的时间，默认 8 秒。异常退出留下的锁会被接管，即使那个 PID 已经属于别的进程。索引损坏时改用最后一次改动之前的那份，坏的留在旁边，名字带上发现的时间；那份也读不了时目录无法启动，两份都原样保留。别的版本写的索引不算损坏：目录无法启动，文件原样不动。
- 操作记录尚未设置清理期限。索引只存提示词的 SHA-256 摘要，能读到私有文件的人仍可以通过比对摘要猜测短提示词。

<a id="dev-note"></a>
### 开发备注

用 `ctx.oaEmbeddedClaim.resolve` 确认正文归属。Host 按完整会话引用查询，不按标题或标识前缀推断归属。

运行网关客户端测试前，用 `pnpm run typecheck` 生成 Host 描述符。

`tests/deployment.e2e.ts` 用发布版的私有守护进程启动构建好的 Host，归在 `pnpm run test:e2e`。先运行 `pnpm run build`，再运行 `pnpm run test:e2e packages/oa/agent-directory/`。
