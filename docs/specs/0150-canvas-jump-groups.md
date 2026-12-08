# 0150 「新增后固定」的组放大到整张画布

> **状态：** 已完成
> **分支：** `feat/canvas-jump-groups`

## 背景

0003 的「新增后固定」按页签分组：同一个页签里同组的几种场景开进同一张卡，组和组固定住的卡都存在这个页签上（`ContentTabState.bound`）。联动设置重做以后，「新增后跟别的一起固定」要能勾画布上任意几个功能，包括别的页签、别的卡上的：比如 agent对话树打开的对话和 agent对话框打开的文件进同一张卡。组只在一个页签里，就做不到。

这一份把组放大到整张画布：组 id 在画布上唯一，组固定住的卡存在画布上，「一起固定」的勾选能跨页签，给联动面板一份按功能读的数据。联动面板的界面由联动负责人另做（需求 0128），调这一份给的接口。

## 用户场景

1. 在 agent对话树的「对话」那一行勾上 agent对话框的「文件」：之后从对话树打开对话、从对话框打开文件，都进同一张卡。
2. 在对话框那边看「文件」那一行，也显示跟对话树的「对话」一起固定；从哪一边去掉勾，两边都不再一起。
3. 同一张卡里有两个同类页签：它们出厂的组互不相干，各自固定各自的卡。
4. 一组固定住的卡里正好放着组里某个功能所在的页签（比如把对话树拖进了这张卡）：从这个页签打开时不开进它自己这张卡，新开一张，整组改固定到新卡；从组里别的页签打开照旧开进原来那张，直到新卡出现。
5. 组固定住的卡被整张并进别的卡、或者它的页签都被拖走，组改指向接收的那张卡；用户关掉这张卡，下次打开时新开一张重新固定。
6. 同一个页签里的「同一张」照 0003 的样子用，行为不变。

## 验收标准

- [x] 出厂「新增后固定」的组 id 带上页签：`页签 id#声明的组名`，没写组名的用场景 id；两个同类页签的出厂组不撞。用户新起的组照旧由框架生成。
- [x] 组固定住的卡从页签挪到画布：画布状态多一份「组 → 卡」（`groupCards`），存下来、读回来；内容页签上不再有 `bound`。读到指向不在的卡的、写坏的，去掉或当没固定过，记一笔。不做旧数据迁移，也不加兼容的代码：产品还没发版，数据只有开发期的。旧版存下来的规则里，「同一张」勾过的组名不带页签（比如 `companion`），新版的出厂组名带上了页签，这些裸组名没人换，会有两个后果：① 同一个页签里原来勾进同一组的场景跟出厂那组分开了，各成一组，面板上标「改过」；② 两个同类页签都勾过的，存的都是 `companion`，在新模型里成了跨页签的同一组，会开进同一张卡。开发期的用户数据少，遇到了就在联动面板里重新选一次。
- [x] `setJumpRules` 一次改几个页签：收「页签 id → 这个页签自己改的那一套规则」；有一个页签不在、不是内容页签，或者「选择已有」指的卡不在，整条被拒、一个都不改。
- [x] 「一起固定」的勾选（`rulesForSameCard`）在画布上任意两个功能（页签 + 场景）之间算，勾上、去掉的规则照 0003：勾上时并进这一组，它那组只有它自己、有固定住的卡而这一组还没有，就整组改用它的组、沿用它的卡；勾的是「每次新增」「选择已有」的，改成跟这一组。去掉时它单独一组，出厂那组没别人用就回出厂那组。已经是要的样子时交回空的改动。
- [x] 联动设置里选目标（`rulesForChoice`）也按画布算：改成「新增后固定」时，原来就单独一组的组不变、只去掉「自动改的」，跟别的一起的拿出来单独一组；选的就是现在的样子时交回空的改动。
- [x] 给联动面板读的 `jumpFeaturesOf`：画布上每个功能现在的规则、出厂默认、改没改过、同组的还有谁（跨页签）、现在开到哪张卡；按卡、页签、声明场景的顺序。「选择已有」指的卡已经关掉时，开到的卡是 `null`。
- [x] 组固定住的卡正好是发起页签自己所在的卡：新开一张，整组改固定到新卡。挪页签、并卡不再为这种情况解绑。
- [x] 组固定住的卡因为页签都被挪走而消失，组改指向接收的卡；用户关掉的不改。
- [x] 连线按画布上的组画：组里每个功能所在的页签都连到组固定的那张卡。
- [x] 0003 的单测和端到端照跑照过，同一个页签里的「同一张」行为不变（功能对等，见「验收记录」）。

## 设计

动到 `client-core` 的导出和画布状态，按[协议变更](../development.md#协议变更)走。插件不用改：`opens` 的写法和意思都没变，组名还是在一个页签里起的。

### 数据

```ts
export interface CanvasState {
  // …
  /** 「新增后固定」的组 → 固定住的卡，整张画布一份（需求 0150）。 */
  readonly groupCards: Readonly<Record<string, CardId>>;
}

export interface ContentTabState {
  // …
  readonly jump?: Readonly<Record<string, JumpRule>> | undefined; // 不变：场景 → 自己改的规则
  // bound 去掉
}
```

- **组 id 在画布上唯一。** 规则写法不变：`{ target: 'bound', group }`。出厂的组 id 是 `页签 id#组名`：页签 id 里没有 `#`，第一个 `#` 前面就是页签，组名里有什么字符都不会跟别的页签撞；用户新起的组是 `group_` 开头的随机 id，也不含 `#`。
- **组固定住的卡存在画布上**，跟卡片、页签一起存、一起读，读的时候去掉指向不在的卡的。

### 读和改

```ts
/** 画布上的一个功能：哪个页签的哪种场景。 */
export interface JumpFeature { readonly tabId: TabId; readonly kind: string }

/** 一个功能现在的样子，给联动面板读。 */
export interface JumpFeatureState extends JumpFeature {
  readonly cardId: CardId;           // 功能所在的卡
  readonly rule: JumpRule;           // 现在用的规则
  readonly factory: JumpRule;        // 出厂默认
  readonly isChanged: boolean;       // 自己改过
  readonly mates: readonly JumpFeature[]; // 同组的别的功能
  readonly targetCardId: CardId | null;   // 现在开到哪张卡
}

export type OpensLookup = (componentId: string) => OpensDeclaration | undefined;
export type JumpRuleChanges = Readonly<Record<TabId, JumpRules>>;

export function jumpFeaturesOf(state: CanvasState, opensOf: OpensLookup): JumpFeatureState[];
export function rulesForChoice(state, opensOf, choice: TargetChoice): JumpRuleChanges;
export function rulesForSameCard(state, opensOf, toggle: SameCardToggle): JumpRuleChanges;
export function groupCardOf(state: CanvasState, group: string): CardId | undefined;
export function factoryRuleOf(tab, opens, kind): JumpRule | undefined;

// 画布模型的命令，风险不变（safe）
setJumpRules: { input: { rules: Record<TabId, JumpRules> }; output: void };
```

- **改规则交回「页签 → 规则」**：勾选一下可能改到几个页签，面板把整份交给一条 `setJumpRules`，撤销、只读拒绝都按一条命令算。两个函数都幂等：已经是要的样子交回 `{}`，面板可以照发、什么都不会变。
- **`jumpFeaturesOf` 是联动面板唯一要读的**：选的是哪一项、同组还有谁、开到哪张卡（连线也用它），面板不用自己拼组。`targetCardId` 只算卡还在的；「选择已有」的卡关掉了是 `null`，规则还是那条，面板据此说「原来选的卡已经关掉了」。
- **组固定的卡正好是发起页签自己的卡时新开一张**：0003 是挪页签时解绑。组跨了页签以后，这张卡可能是组里别的功能的正常目标，解绑会连带把它们也拆了；所以挪的时候不动，从这个页签打开时（`openFromTab`）不开进自己这张，新开一张、整组改固定到新卡。想开进自己这张卡，用「选择已有」。

### 考虑过、没选的

- **组固定住的卡还存在每个页签上**：组跨了页签，同一组的卡要在几个页签上各存一份、一起改，存的人一多就对不上。
- **另加一条跨页签的命令，`setJumpRules` 保持一次一个页签**：面板要分辨该发哪条；一次一个页签的就是只有一个页签的这条，不用两条。
- **挪页签、关页签时清掉没人用的组**：组里有谁要看各组件的 `opens`，画布模型不认识组件；留下的只是几条用不到的记录，读的时候不看。

### 怎么验证

- `packages/client-core/src/routing/jump-rules.test.ts`：取规则、画布上的功能、选目标、一起固定的勾选，每一条规则单测。
- `packages/client-core/src/routing/open-delivery.test.ts`、`jump-commands.test.ts`：投递和命令，含组固定的卡正好是发起页签自己的卡。
- `packages/client-core/src/routing/follow-tabs.test.ts`：挪页签、并卡以后组跟着走；性质测试随机挪页签、并卡、关卡、打开，检查规则和组从不指向被挪走而消失的卡，「新增后固定」也从不开进发起页签自己的卡。
- `packages/client-core/src/storage/*.test.ts`：组固定住的卡存下来、读回来、修坏数据。
- `tests/e2e/canvas-shell/open-routing.spec.ts`：0003 的端到端照跑，经测试钩子的 `jumpFeatures` 读开到哪张卡。

## 验收记录

| 验收标准                      | 怎么验的                                                                                                                                                                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 出厂组 id 带页签              | `jump-rules.test.ts`「出厂默认的组 id 带上页签：没写组名的用场景 id，两个同类页签的出厂组不撞…」；端到端「同一张卡里两个链接页签各配各的…」两个页签各固定各的卡                                                                                                                              |
| 组固定住的卡存在画布上        | `canvas-state.test.ts`、`records.test.ts` 的 schema；`persistence.test.ts`「页签上的跳转规则、组固定住的卡也存下来、读回来（需求 0003、0150）」；`repair.test.ts`「组固定住的卡（需求 0150）：读回来，指向不在的卡的去掉…」；`apps/web/src/storage/indexed-db-storage.test.ts` 照过          |
| `setJumpRules` 一次改几个页签 | `jump-commands.test.ts`「setJumpRules 一次换掉几个页签自己改的规则；指定的卡不在、页签不在、规则写错时整条被拒，状态不变」                                                                                                                                                                   |
| 一起固定的勾选跨页签          | `jump-rules.test.ts`「一起固定的勾选」十一条：同一个页签里、跨页签勾上和去掉、勾的是每次新增和选择已有、自己还不是新增后固定、沿用它的卡、两边都有卡、关掉的卡不算、回出厂那组、已经是要的样子不改、报错                                                                                     |
| 选目标                        | `jump-rules.test.ts`「联动设置里选目标」七条，含「选的就是现在的样子：交回空的，什么都不动」                                                                                                                                                                                                 |
| `jumpFeaturesOf`              | `jump-rules.test.ts`「画布上的功能（需求 0150）」两条；`apps/web/src/test-hook.test.ts`「jumpFeatures 读每种场景现在怎么跳、开到哪张卡…」                                                                                                                                                    |
| 组固定的卡是发起页签自己的卡  | `open-delivery.test.ts`「组固定的卡正好是发起页签自己所在的卡（需求 0150）：新开一张，整组改固定到新卡」；`jump-commands.test.ts`「mergeCards 执行完组固定的卡跟着走；moveTab 把页签挪进组固定的那张卡…」；`follow-tabs.test.ts` 的性质测试；端到端「固定住的卡关掉后再打开就新开一张…」末段 |
| 组跟着挪走的页签              | `follow-tabs.test.ts`「整张并进别的卡…」「页签一个个拖走…」「最后一个页签拖出来变成新卡…」「用户关掉的卡不管…」                                                                                                                                                                              |
| 连线按画布上的组画            | `jump-links.test.ts`「组跨了页签（需求 0150）：组里每个功能所在的页签都连到组固定的那张卡」                                                                                                                                                                                                  |
| 功能对等                      | 见下表                                                                                                                                                                                                                                                                                       |

功能对等：0003 的每一条测试都还在，多数只改了取「固定住的卡」的地方（页签的 `bound` → 画布的 `groupCards`、测试钩子的 `jumpFeatures`）、`setJumpRules` 的入参和测试名里的说法。按这一份的新规则改了期望的有三处，都是上面验收标准里定的：

- `jump-rules.test.ts`「两种不都是「新增后固定」时不能进同一张」原来期望报错，现在是「勾上的是每次新增、选择已有的：改成跟这一组」。界面上不是「新增后固定」的照旧灰着，端到端「「同一张」多选…」照过。
- `follow-tabs.test.ts`「拖进它固定的那张卡：解绑…」和 `jump-commands.test.ts` 第三条原来期望解绑，现在期望组照样留着、从它打开时新开一张。
- 端到端「页签拖进它固定的那张卡」原来期望解绑，现在期望再打开时新开一张、整组改固定到新卡。

| 测试文件                                                                                                                                                                                                                       | 原来   | 现在   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------ |
| `packages/client-core/src/routing/jump-rules.test.ts`                                                                                                                                                                          | 18     | 26     |
| `packages/client-core/src/routing/open-delivery.test.ts`                                                                                                                                                                       | 12     | 13     |
| `packages/client-core/src/routing/jump-links.test.ts`                                                                                                                                                                          | 2      | 3      |
| `packages/client-core/src/storage/repair.test.ts`                                                                                                                                                                              | 11     | 12     |
| `apps/web/src/test-hook.test.ts`                                                                                                                                                                                               | 9      | 10     |
| `follow-tabs`、`jump-commands`、`open-router`、`canvas-commands`、`canvas-model`、`canvas-state`、`persistence`、`records`、`write-queue`、`editor-claim`、`indexed-db-storage`、`packages/workbench/src/links/links.test.tsx` | 共 217 | 共 217 |
| `tests/e2e/canvas-shell/open-routing.spec.ts`                                                                                                                                                                                  | 11     | 11     |

另外：分支上 `pnpm check:quick` 全量通过；Chromium 端到端 `tests/e2e/canvas-shell`、`storage`、`plugin-link`、`conversation-tree`、`file-tree`、`appearance/shell-tokens.spec.ts`、`web-entry.spec.ts` 和 `plugins/chat/e2e` 通过。
