---
description: "用每个 OpenAtelier 对话都用的界面显示 agent 目录里的对话。"
kind: "package-reference"
---

# @openatelier/chat-agent-sessions

[English](README.md) | 中文

## 概述

这个私有浏览器插件用 DSH 对话的界面显示目录里每个 agent 的对话。公共 agent 协议和 DSH 之间的翻译只在这个包里，而且不依赖对话属于哪个 agent。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

注入 `agentSessions`，类型从 `./client/service` 引。`agents` 列出 Host 提供的 agent，`sessions` 是目录对每个会话的描述，`choices` 是每个空白对话选中的 agent。`choose(draft, choice)` 选定由谁来开始空白对话，发出第一条消息时才建会话。管页签的界面用 `showStarted` 登记，让页签改为显示这个会话。`states` 说明每个打开的会话现在的情况，`planReviews` 按批准卡打开计划用的地址给出正在等批准的计划，答过的不在里面，`configure` 让它换设置继续，`onCommand(action, run)` 执行 `/` 命令代表的动作。`setArchived` 归档或恢复会话，`refresh` 重新查找 agent。`copyDraft(from, to)` 让另一个目录里的空白对话照这一个原样开始，并告诉调用方那个目录已知不提供哪几样。发第一条消息时才发现某个开关或人设不提供，就去掉它、说出是哪一样，用户再发一次才开始。

<a id="understand-the-implementation"></a>
## 理解实现

每件事一个目录。目录里的 `register.ts` 把画面放进界面，`*-service.ts` 放它在 `ctx.agentSessions` 里的那一部分和类型，`locales.ts` 放它的文字。`index.ts` 造好大家共用的东西（`window-parts.ts`）再逐个调用；`service.ts` 和 `locales.ts` 只把各部分合起来。`source.ts` 对会话做同样的事：`directory/session-list.ts` 管列表，`send/` 和 `queue/waiting.ts` 管消息，`settings/session-settings.ts` 管对话用什么跑，`transcript/session-log.ts` 管打开着的对话。

`AgentSessions`（`source.ts`）登记到 `ctx.sessionSources`：把目录里的会话列进 `ctx.sessions`，并回答关于它们的调用。它还按目录报的动作告诉 `ctx.remoteAccess` 每个会话接受哪些端点，其余功能的按钮界面就不画。`AgentDrafts`（`directory/drafts.ts`）通过 `ctx.conversation.senders` 接管空白对话输入框的发送。`AgentRequests`（`requests.ts`）用 DSH 自己的批准卡和提问面板显示请求，改文件的批准会带上要改的内容。

`AgentDeliveries`（`directory/deliveries.ts`）保留每条消息，直到确定它的结果，刷新页面也不丢。结果不明的消息会挡住同一会话后面的所有消息，所以发送返回时、索引列出它时、打开对话时都会去查。到了的从输入框里清掉；没到的放回输入框，用户正在写别的内容时就在输入框上方等着（`dock/`）。谁也说不清时，用户可以用第一次的编号再发一次，目录不会送两遍。

更换共用这段对话的连接时，切换排在当前投递之后。分界行跟在已进入对话的最后一条提问后面，历史尚未到达时用回执里的消息编号定位。仍在排队或已被拒绝的消息不改变分界位置。

`AgentCommands`（`directory/commands.ts`）列出 agent 在 `/` 后提供的命令，空白对话也有。agent 自己的命令按文字发给它；代表界面动作的命令由登记了该动作的一方执行，没人登记就不列；它的说明和参数提示按动作取这里的文案，跟着界面语言走，agent 自己的命令照原文显示。`AgentReading`（`directory/reading.ts`）把用户没看过的回复告诉 `uiSession.sessionStatus`。

从菜单选 agent 命令时，在输入框补全命令名并留一个空格，下一次发送才交给 agent。发送快捷键和忙时行为分开设置。选 ⌘/Ctrl+Enter 发送时，普通回车换行。工作区改动显示当前工作区的增删行数，点开才读文件。后台命令停止失败时，命令退出后可以清掉提示。

对话换到另一个 agent，或者换到把对话存在别处的连接，都跟着下一条消息走。在那之前，选择只记在这个窗口里（`moves`、`planMove`，`directory/moves.ts`），不会自己换；没有页签显示这个对话时就不记了。正在跑时发的那条进队列等这一轮结束，选择也跟着它走。对方打不开时，对话留在原处，消息和附件回到输入框。对话里有一行写明从哪里起换了谁、带了什么（`notice/MoveDivider.tsx`）；答过的不止一家时，每一轮上面那行写明是谁答的（`turns/TurnHeader.tsx`）。

等待的消息由 agent 的守护进程保管，`AgentQueue`（`directory/queue.ts`）转达用户对它们做的事。输入框上方的排队条（`queue/QueueStrip.tsx`）在同一个插槽里顶替 DSH 的那条：写明一条消息会把对话换到哪家、是谁发来的，提前发一条时连同它前面的一起发，把用户自己的消息取回输入框、替换里面现有的内容（`queue/taken-back.ts`）。正在跑时回车做什么由 `BusyEnter`（`queue/busy-enter.ts`）决定：DSH 的输入框只认两种做法，并记着回车是哪一种；第三种“打断”由本包另记。选它的那一行在设置的“对话”页。没跑成的一轮写明原因，从不替用户重发：用量到上限时可以换一家或换回上一家，原话放回输入框；上下文满了可以压缩。

各家的模式用同样的四个叫法，下面一行写这一家在这一档具体怎么做（`modes/`）。文案按档和做法写，不按是哪一家，输入框、批准卡和高级配置用的是同一处（`modeWords`）。不认识的模式保留那一家自己的名字，并加一句提醒。认识的开关（比如快速模式）连同选项值也在一处写（`switches/`，`switchWords`），按 id 认，不按是哪一家；不认识的照那一家的原文。先做计划是其中一个开关，按类别认；`/plan` 打开它，还没发第一条时也行。计划的批准卡打开时选中对话原来的那一档，不管是哪一档。改选另一个可能不问就动手的，先确认一次。

第一条消息要等 agent 启动，得好几秒。草稿里马上显示这条消息和“工作中”，输入框同时变空（`AgentDrafts.start`，用 `SubmissionHandle.show`）。新对话先收到这条消息，再顶替草稿的页签，所以消息一直都在。agent 起不来时，消息从对话里撤下，文字和附件回到输入框，那里写明原因，用户关掉才消失。

实时计时从用户消息的时间开始，收到轮次起止时间后更新，结束后也接收迟到的记录。缺失的起止时间分别取本轮首末内容的时间，不取收到事件的时间。对话设置可让新思考块自动展开，每块在继续输出时保留读者手动选择的开合状态。

`RowTranscript`（`transcript/transcript.ts`）把行读成 DSH 会话事件。DSH 只往日志后面追加，而一行可以原地变化，所以后续事件说不清的变化会重开窗口，编号接着被替换的窗口往下排。有内容的窗口从很大的编号开始，给之后加载的更早轮次留出位置。

输入框上方的一排胶囊（`dock/PillDock.tsx`）显示对话的目标、子 agent、后台命令和待办，不管由哪个 agent 来跑。这些从目录里那个会话的状态取（`dock/agent-pills.ts`），待办用 DSH 的 `todos` 投影。改目标用 agent 自己的命令，当作用户的消息发出去；编辑回到输入框里。有请求等用户处理时不能暂停、恢复、清除：Paseo 会让 Claude 把插话当成拒绝那个请求。没有暂停的 agent 正在跑时也不能清除，它可能只把命令当成一句话。创建子 agent 的那一步（`tasks/TaskCall.tsx`）就是 DSH 的 `ToolRow`，点它打开子 agent 的对话，那里由 `tasks/TaskBar.tsx` 占输入框的位置，`tasks/TaskBrief.tsx` 在它收到的每件事上面写明是主对话交给它的；DSH 自己的子 agent 收到的事不是用户消息，由 `tasks/TaskTrigger.tsx` 画，别的起因照旧交给 DSH。`mark.tsx` 提供所用 agent 的标，DSH 把它画在正在跑的那一行和这些步骤上。

工具的返回按对应 DSH 视图要的形式给：命令带退出码，文件带 agent 给的行号，网页搜索带找到的页面。开头被截掉的输出会说明，被拒绝和被停止分开说。不经过模型就有回答的命令按 DSH 自己的命令来讲，agent 在回复之外的提示用本包的一种行（`notice/`）。

失败用用户看得懂的话说（`errors.ts`），Host 自己的消息只进日志。文案有界面的八种语言。

agent 因为上一个后台进程还没退完而连不上时，每十秒自己重试一次（`directory/leaving.ts`），因为退完了没有谁来通知。

<a id="model-experience"></a>
## 模型体验

无。本包把用户输入原样交给 agent 目录，再画出返回的内容。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 消息只能带文字，附件会被拒绝。
- 改过的排队消息会排到其他消息后面，队列也不能换顺序。
- agent 自己的开关还不显示。
- 加图片时按对话现在这家的限制检查，发送时再按要换过去的那家检查。
- 目录里的 agent 有没有达成目标不知道，所以目标一直留到用户清除；agent 自己定的目标不显示。
- 目录里的 agent 的后台命令在跑时，写了什么不显示。
- 一轮用了多少只有 Claude Code 说得出，是它取整过的数，没有总数。

<a id="dev-note"></a>
### 开发备注

整窗用例通过真实目录跑一个按脚本应答的 agent（`tests/support/scripted-agent.mjs`）。
