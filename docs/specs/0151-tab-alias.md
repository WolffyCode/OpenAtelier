# 0151 页签别名：给页签起个自己的名字

> **状态：** 已完成
> **分支：** `feat/tab-alias`

## 背景

页签上显示的名字是组件给的：agent对话框写对话的标题，目录树写打开的目录名。同一张画布上开着好几个同类的页签时，用户想按自己的意思叫它们（「周报」「修登录」），又不想改对话本身的标题——那个在 agent对话树和别的地方也看得到。

这一份做外壳这一半：页签能存一个别名，显示名别名优先，页签条和单页签的标题上能原地改名。页签右键菜单里的「重命名页签…」「恢复原名「…」」归联动的负责人（需求 0129），它调这一份给的入口。

## 用户场景

1. 在页签右键选「重命名页签…」：页签条上那个页签（卡里只有一个页签时是标题栏的标题）原地变成输入框，全选着现在显示的名字，占位字是原名；打字、↩ 存下，Esc 不改，点别处也存。
2. 改过名的页签，页签条、标题栏、状态栏、联动面板、关卡时的确认、拖动时跟着的标签都写别名；鼠标停在页签上写「周报（原名：整理本周进度）」。
3. 清空再 ↩，或者改成跟原名一样：去掉别名，显示回原名。右键「恢复原名「…」」也是去掉别名。
4. 别名跟着页签走：拖到别的卡、拖出来变成新卡都还在；刷新页面还在；关掉页签就没了。
5. 另一个窗口在写这张画布时，这个窗口是只读的，改名跟别的改画布的操作一样不执行。

## 验收标准

- [x] 内容页签多一个可选的别名，去掉前后空白后不空，最多 60 个字；存下来、读回来都在。读到不合规则的别名宽容地收：去掉前后空白、超过 60 个字的截到 60 个字，整理完是空的、不是文字的当没有别名，页签和它的组件、参数、跳转规则照样留着。空白页签没有别名。
- [x] 画布模型多一条命令 `renameTab({ tabId, alias })`，风险 `safe`：去掉前后空白；`null`、空串、只有空白是去掉别名；超过 60 个字、空白页签、画布上没有的页签报错。只读窗口里被拒。
- [x] 显示名的取法：别名 → 组件给的标题 → 卡片类型的名字 → 组件 id，外壳所有显示页签名的地方都经 `readTabDisplay`；它同时交出不看别名的原名和别名本身。
- [x] 改过名的页签，悬停写「别名（原名：原名）」。
- [x] 原地改名的输入框：全选显示着的名字、占位是原名、再打字最多 60 个字；↩ 和点别处保存，Esc 不改；清空、改成跟原名一样是去掉别名；原名超过 60 个字、改完还超长的截到 60 个字存下来；没改就 ↩ 不发命令；输入法选字时的 ↩ 不算保存（认 `isComposing`，也认 Safari 给的 `keyCode` 229）；Esc 不去还原放大的卡；↩、Esc 改完以后焦点回到页签上（卡里只有一个页签时回到这张卡），点别处保存不抢焦点。
- [x] 给页签菜单的入口：`CardActions` 的 `startRenamingTab(tab)`（进入改名，空白页签不进）和 `renameTab(tab, alias | null)`（`null` 就是恢复原名）。
- [x] 别名跟着页签走：挪页签、拖出来变成新卡都还在。

## 设计

动到 `client-core` 的导出，按[协议变更](../development.md#协议变更)走。插件不用改：它们只给 `tab.title`，别名盖在外面。

### client-core

```ts
export interface ContentTabState {
  // …
  /** 用户给这个页签起的名字：只盖住显示的名字；没改过名就没有这一项。 */
  readonly alias?: string | undefined;
}

/** 页签别名最多几个字。 */
export const TAB_ALIAS_MAX_LENGTH = 60;

/** 整理成能存的别名：去掉前后空白、超长的截到上限；整理完是空的给 null。 */
export function tidyTabAlias(text: string): string | null;

// 画布模型的新命令，风险 safe
renameTab: { input: { tabId: TabId; alias: string | null }; output: void };

export interface TabDisplay {
  readonly title: DisplayText; // 显示的名字：别名优先
  readonly originalTitle: DisplayText; // 新加：不看别名的名字
  readonly alias: string | null; // 新加：没改过名是 null
  readonly icon: string;
  readonly isDirty: boolean;
}

export interface DescribeTabInput {
  // …
  readonly alias?: string | undefined; // 新加
}
```

- **别名存在画布的页签上**：它是「这张画布上这个页签叫什么」，跟页签的位置、跳转规则一样属于画布；不存进组件的内容，组件不知道也不用管。挪页签、并卡的命令原样带着页签对象，别名自然跟着走。
- **「跟原名一样就去掉」在界面里判**：原名是组件按此刻的状态和界面语言给的，画布状态里没有，命令判不了。命令只管去空白、空的去掉、超长报错；输入框把跟原名一样的换成 `null` 再交来。
- **写的时候严格，读的时候宽容**：`renameTab` 收到超长的报错（[code-style.md](../code-style.md)「配置错了尽早大声报错」）。输入框的字数上限只拦再打字，拦不住一开始填进去的长原名，所以输入框交给命令之前先整理：去掉前后空白、超过 60 个字的截到 60 个字（`client-core` 的 `tidyTabAlias`）。上限跟 `renameTab` 一样按码元数算，截在 emoji 这类占两个码元的字中间时去掉剩下的半个，不按「字」截：60 个 emoji 有 120 个码元，命令照样判超长。存下来的别名读回来时也用它整理，整理不出来的当没有别名：别名只是显示用的名字，不能为它丢掉整个页签（以后放宽了上限、用户又退回旧版本，就会读到超长的）。
- **按定的默认**：原名超长、改完还超长时截到 60 个字存下来，不在框里提示、不让框停着——页签条上本来就放不下这么长，截掉的是看不见的那一截。
- **`describeTab` 管优先级**：别名优先是规则，放在 `client-core` 的纯函数里单测；外壳的 `readTabDisplay` 只把页签上的别名传进去。

### 外壳

- 界面临时状态多一项「正在改名的页签」（`renamingTabId`），`startRenaming(tabId)`、`stopRenaming()`。页签条和单页签标题上，正在改名的那个页签的名字换成输入框（`card/tab-name.tsx`）。
- `CardActions` 加 `startRenamingTab`、`renameTab`，页签菜单调它们，跟调 `closeTab` 一样。
- 悬停文字、输入框里填完存什么，各是一个纯函数（`tabHoverText`、`aliasFromInput`），在 `card/tab-display.ts`。
- 输入框按 ↩、Esc 时先存完、再把焦点还给页签条上的页签（卡里只有一个页签时还给卡）；Esc 标成处理过（`preventDefault`），画布的「放大时按 Esc 还原」认这个、不还原。

### 考虑过、没选的

- 别名存在组件的内容里（让组件自己管）：每个组件都得实现一遍；空白页签变成内容页签、组件没登记打不开的时候都没地方放。
- 命令里也判「跟原名一样」：要把原名一起传进命令，原名还随语言变，存下来的别名可能在换语言以后又「跟原名一样」了。
- 菜单直接把页签条切进改名状态（菜单拿着页签条的引用）：菜单和页签条是两个人的代码，经 `CardActions` 这一个入口，两边谁都不认识谁的内部。

### 怎么验证

- `packages/client-core/src/models/canvas-commands.test.ts`「renameTab（需求 0151）」：改、去空白、去掉、60 个字的边界、空白页签和没有的页签报错、挪页签和拖出来带着别名。
- `packages/client-core/src/models/canvas-state.test.ts`：存下来的别名的 schema、`tidyTabAlias`。
- `packages/client-core/src/storage/repair.test.ts`：别名不合规则的页签读回来还在。
- `packages/client-core/src/storage/persistence.test.ts`：别名存下来、读回来；只读页面里 `renameTab` 被拒。
- `packages/client-core/src/runtime/tab-display.test.ts`：别名优先、原名留着，组件出错时也一样。
- `packages/client-core/src/models/command-risks.test.ts`：`renameTab` 是 `safe`。
- `packages/workbench/src/card/tab-display.test.ts`：输入框填完存什么、悬停写什么。
- `packages/workbench/src/card/tab-name.test.tsx`：原地改名输入框的每一种操作。

## 验收记录

| 验收标准                       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 别名的存法和 schema            | `packages/client-core/src/models/canvas-state.test.ts`「存下来的页签别名（需求 0151）」三条（读得回来、不合规则的整理一下、整理完是空的或不是文字的当没有）和「tidyTabAlias」两条（含截在 emoji 中间时去掉半个）；`packages/client-core/src/storage/repair.test.ts`「页签的别名不合规则：整理一下或者当没有，页签、组件和参数都还在」；`packages/client-core/src/storage/persistence.test.ts`「页签的别名存下来、读回来（需求 0151）」                                                                                                                                        |
| `renameTab` 命令               | `packages/client-core/src/models/canvas-commands.test.ts`「renameTab（需求 0151）」：改别名去空白、再改换新的；null、空串、只有空白去掉别名且不留这一项；正好 60 个照收、61 个报错；空白页签、没有的页签报错；`command-risks.test.ts` 里是 `safe`；`persistence.test.ts`「只读时改布局的命令被拒…」里 `renameTab` 被拒                                                                                                                                                                                                                                                        |
| 显示名别名优先、交出原名和别名 | `packages/client-core/src/runtime/tab-display.test.ts`「改过名的页签显示别名，原名留着…（需求 0151）」，原有三条也核对了 `originalTitle`、`alias`；外壳每个写页签名的地方原来就经 `readTabDisplay`（页签条、标题栏、状态栏、联动面板、关卡确认、拖动标签、页签菜单），这一份只改了它                                                                                                                                                                                                                                                                                          |
| 悬停写「别名（原名：…）」      | `packages/workbench/src/card/tab-display.test.ts`「悬停：改过名的写「别名（原名：…）」…」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 原地改名的输入框               | `packages/workbench/src/card/tab-name.test.tsx` 十二条：开始改名后填着显示的名字、全选、占位是原名；↩ 存并去空白、输入框收起；点别处也存；Esc 不改；清空去掉别名；跟原名一样去掉别名；没改就 ↩ 不发命令；输入法选字时的 ↩ 不算保存（`isComposing` 和 `keyCode` 229 各一次）；Esc 标成处理过（直接看事件的 `defaultPrevented`），画布不还原放大的卡；↩、Esc 以后焦点回到页签、点别处不抢；卡里只有一个页签时 ↩ 以后焦点回到这张卡；原名超过 60 个字删几个字再 ↩ 截到 60 个字。存什么的规则另有 `tab-display.test.ts`「输入框里填完存什么…」「原名超过 60 个字、改完还是超长…」 |
| 给页签菜单的入口               | `CardActions.startRenamingTab`、`renameTab`（`packages/workbench/src/card/card-actions.ts`）；菜单项由需求 0129 接上，它的端到端走完整条                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 别名跟着页签走                 | `canvas-commands.test.ts`「别名跟着页签走：挪到别的卡、拖出来变成新卡都还在」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
