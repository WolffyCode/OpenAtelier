---
description: "OpenAtelier 画布的通知：插件、卡和宿主自己告诉用户一件事的唯一口子。"
kind: "package-reference"
---

# @openatelier/notices

[English](README.md) | 中文

## 概述

这个私有包是插件、卡和宿主自己告诉用户一件事的唯一口子（S11 二）：谁有事要说，谁发一条通知，怎么展示只由宿主定。浏览器插件（`./client`）用同一个模型提供 `ctx.notices` 和 `ctx.noticeCenter`，并把标记交给画布。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

插件用 `ctx.notices.channel(pluginId, pluginName?)` 拿到自己的口子，用 `registerKind({ kind, level, icon, tone, defaultEvent, goLabel?, listed? })` 登记种类（`tone` 是种类色块的颜色名，颜色由宿主按名字取，插件定不了颜色；`goLabel` 是琥珀那一行上唯一那个按钮的字，不写就是「去看看」；`listed` 是设置里这一种的名字和说明），发、改、撤回、标处理完自己的通知；`onAction` 收自己通知上的按钮。一条通知是 `action`、`info` 或 `quiet`，不能高过它种类登记的档。通知中心、从铃铛滚出来的那一行和画布列表读 `ctx.noticeCenter`：按组合并后的通知和每条读没读过、铃铛的数、滚出来的那一行、勿扰、每张画布最要紧的未读档，以及标读过、清掉、按按钮、打开一条通知的命令。

本包照登记的种类填设置里的「通知」页：`action` 种类一直提醒，`info` 种类有开关，`quiet` 种类不列；`@openatelier/` 以外的插件登记的种类单独一张卡，写着插件名。后台一半把用户设的存在 profile 条目 `oa-notices` 的设置里：`muted` 是关掉的种类，`system` 是哪些通知也发给系统（`off`、`action`、`all`，默认 `action`）。

<a id="understand-the-implementation"></a>
## 理解实现

`NoticeModel`（`./client/model.ts`）持有所有通知，它就是 `ctx.noticeCenter`；铃铛、中心和小点只画它，所以它们不在的时候通知、计数和标记照样在。通知的键是它插件的 id 加它自己的 id。一行最多画两个按钮，从选项里挑一个的提问最多四个（`NOTICE_ACTIONS_MAX`、`QUESTION_CHOICES_MAX`），多出来的宿主不画。同一个会话的通知合成一行，最新的在上面；要用户处理的那条单独一行，处理完以后再留两秒写结果。正在看着的会话或卡（`ctx.canvas.view.seen`）发来的消息一到就算读过、不滚；要处理的只有打开或按了按钮才算读过。会话最后一张卡关掉时，它的消息清掉、要处理的留着。打开一条通知：只有一张卡就去那张，一张都没有就在当前画布开一张，有好几张就把这几张交回去让用户选，上次选的那张在前（`./client/canvas-places.ts` 经 `ctx.canvas`、`ctx.canvases` 切画布和露出）。滚出来的那一行（`./client/rolling.ts`）：1.5 秒内来的并成一行，同一来源的消息 10 秒只滚一次、要处理的每条都滚，勿扰时只滚要处理的，`info` 那一行 5 秒后收回、指着时不计时，琥珀那一行等处理了才走。不管从哪打开通知中心，那一行都收走，中心开着时滚出来的当场收（`./client/ui/index.ts`）；那一行上的唯一一个按钮跟点这一行一样去，插件自己的按钮只在中心里画。中心里键盘作用在选中的那一行（`./client/ui/center-selection.ts`）：打开时选「要你处理」第一行，↑↓ 换，指针真挪到一行上就选它，⌘↩ 和数字键作用在它上面。每张画布、当前画布上的每张卡，有没读的就按最高一档标，字用那一档最新那条的；画布的标记经 `ctx.canvases.registerMarks` 交出去。通知存在 `localStorage` 里，一条一个键 `openatelier.notices.kept/<通知的键>`（`./client/kept.ts`），所以一次改动只写它新加的、改了的那几条，再把不留的取走；最后一次改动之后过一会儿写，窗口关掉时马上写。存储只要有 `getItem`、`setItem`、`removeItem`、`key`、`length` 就行（`NoticeStorage`）。读过的消息 7 天后清掉，最多留 500 条、先清最早读过的，还在等的要处理的不跨重启留着（它的插件会再发），形状不对的那条不要、顺手取走。勿扰存在 `openatelier.notices.doNotDisturb`。软件自己的通知经 `appChannel` 发，归「软件和后台」（`isFromApp`）：`./client/host-notices.ts` 跟着 `ctx.hostStatus.local`，每断一次只有一条——重连时告诉一声，写下一次是第几次、几秒后；2 分钟连不上变成要你处理，给「重试」和（桌面版才有的）「重启后台」；连上以后收走，另留一条只记一笔的「重新连上了」。从没连上过的归启动屏。

关掉的种类发来的通知记成 `quiet`。`NoticePreferences`（`./client/preferences.ts`）读同步过来的配置，改动当场生效，后台没存上就退回去。`OutsideNotices`（`./client/outside.ts`）挑哪些也发给系统：要处理的只要 `system` 不是 `off` 就发，消息只在 `all` 而且没开勿扰时发；读过、处理完或撤回了就收走。桌面版由主进程发（`./client/desktop-notifier.ts`，`dshDesktop.notices`），浏览器用它自己的通知（`./client/browser-notifier.ts`）；软件有窗口在最前面时两边都不发，几个窗口来的同一条只弹一次。点了一条，窗口到最前面、设置收起、打开这条通知。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 另一个窗口要重新打开才看得到这个窗口里的读过和清掉。
- 通知只记本窗口所在的主机。
- 桌面版只有发失败时才知道 macOS 不让发通知；用户放行以后，等下一条通知，或从这一页打开过系统设置，页面才恢复。
- 浏览器只在这个地址有网页开着时才弹通知，而且只有 https 和 localhost 能用。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
