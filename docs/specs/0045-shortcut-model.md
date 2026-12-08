# 0045 快捷键模型：四层、里层优先、每条快捷键可查可改

> **状态：** 已完成
> **分支：** `feat/shortcut-model`

## 背景

维护者要求快捷键有一个统一的模型：按全局、焦点卡、页签内容、页签里的弹层四个维度分层，层与层之间有优先级覆盖；每个组件都能声明自己的快捷键；以后设置页里有一个页签专门查看和修改快捷键。设置页这次不做，模型要先做好。层与层之间维护者定了**里层优先**：按键先给最里层，里层用到了就停，没用到才往外走（跟 macOS、JetBrains 一样，也跟对话树卡已定的分层一致）。

现在的快捷键是三套各管各的：

- 外壳的键（需求 0025）在 `sdk` 的 `SHELL_SHORTCUTS` 里写死，工作台在捕获阶段**先**截下，卡片不能声明这些键；
- 卡片的键写在组件的 `shortcuts` 里，只有键和命令，没有名字和 id，卡片框在冒泡阶段才接；
- 对话树、对话卡、文件选择器在自己的视图里按键表认键（`tree-keys.ts`、`chat-keys.ts`、`key-table.ts`），外面看不到它们用了哪些键。

结果是：外层的键永远压着里层（文件选择器开着时 ⌘[ ⌘] 只能被外壳截下、什么都不做）；快捷键没有名字和 id，设置页列不出来、也没法改；改了键，按钮提示、菜单里写的字也不会跟着变（文件选择器眼睛按钮的提示没写 ⇧⌘.，维护者不知道有这个键）。

内部引擎的客户端有一套可改的快捷键（绑定表 + 按 id 存的覆盖表 + 设置页），这里照它的做法：每条快捷键有稳定的 id，用户改的键按 id 另存，生效的键 = 默认键 + 覆盖。它没有插件，所以没有「每个组件声明自己的快捷键」，分层是我们加的。

## 用户场景

1. 文件选择器开着，用户按 ⌘[：以后它是选择器的「返回」（选择器在后面的需求里声明），不再被外壳截下。选择器关上后，⌘[ 照旧是换焦点卡。
2. 对话树卡有焦点，按 ⌘F：树卡顶上换成搜索框。焦点在对话卡里按 ⌘F：对话卡没声明这个键，就照浏览器的查找（以后外壳声明了全局的查找再说）。
3. 文件选择器开着，按 ⌘D：选择器没声明 ⌘D，外壳也不在背后新建卡片——弹层开着时外层的键被截下、不做事。
4. 鼠标移到文件选择器的眼睛按钮上，提示写「显示隐藏文件 ⇧⌘.」；以后在设置页把它改成别的键，提示跟着变。
5. 对话树里有焦点的一行，按 ⌘⌫ 归档；光标在树的搜索框里按 ⌘⌫ 是删掉一行字，不归档。

## 验收标准

### 声明

- [x] 每条快捷键有：在所属组件或弹层里唯一的 id、显示的名字、默认键（可以几个）、做什么（调模型的一条命令，或者交给视图自己处理）。完整 id 是 `<所属>:<id>`，外壳的写成 `shell:<id>`。
- [x] 外壳的快捷键（需求 0025 那 7 组）、组件的 `shortcuts`、插件弹层的 `shortcuts` 都用这一种声明；外壳的键不再禁止卡片声明。
- [x] 同一个组件或弹层里 id 重复、键重复（规整后是同一个键）、写法不对、指向不存在的命令，定义时就报错。
- [x] 键的写法多一个修饰键 `Mod`：在 Mac 上是 ⌘，在别的系统上是 Ctrl。

### 分层和先后

- [x] 按一个键从里往外找：④ 弹层 → ③ 页签内容 → ② 焦点卡 → ① 全局，第一个声明了这个键的那一层接住，调它的命令，按键不再往外、也不交给浏览器；都没有声明就照常交给视图和浏览器。
- [x] 弹层是：插件弹层（比如文件选择器）、外壳的菜单和确认框、页签里组件自己画的菜单和下拉（视图给根元素标上弹层）。弹层开着时，它没声明的键不往外层走；外层声明了的带 ⌘、Ctrl、Alt 的键照样截下、不做事，不交给浏览器和 Mac 客户端的默认菜单。正拖着卡、页签、缩放把手时也一样。
- [x] 页签内容是焦点所在的那张卡当前页签的组件；焦点卡是焦点所在的那张卡，焦点不在任何卡里时是最后点过的那张。
- [x] 光标在文字框里时：不带 ⌘、Ctrl、Alt 的键是打字，不算快捷键；编辑文字的键（⌘A ⌘C ⌘V ⌘X ⌘Z ⇧⌘Z，⌘⌫ ⌥⌫，⌘、⌥ 加方向键，带不带 ⇧ 都算）归文字框，不算快捷键。别的组合键在文字框里照样生效。
- [x] 输入法正在组字时按的键都不算快捷键。
- [x] 全屏键（⌘↩、⌃⌘F）照旧由 Mac 客户端主进程在页面之前截下，里层盖不住它。

### 覆盖和显示

- [x] 生效的键 = 默认键 + 覆盖表：覆盖表按完整 id 记「换成哪几个键」，记成空的就是「不用」，没记的用默认键。这次覆盖表是空的（设置页以后做），模型和匹配已经按它走。
- [x] 视图能取一条快捷键生效的键、按当前系统写成显示用的字（Mac 上是 `⇧⌘.`，别的系统是 `Ctrl+Shift+.`），按钮提示和提示语里写的键都从这里取。

### 现有的键搬进模型

- [x] 对话树卡：⌘F 搜索、⇧⌘O 新对话、⇧↩ 在新的对话卡中打开、⌘. 停止这一轮回复、⌘⌫ 归档、⇧F10 和菜单键打开这一行的菜单，都声明成树卡的快捷键，作用在选中的那一行；方向键、↩、Esc 和菜单里按字母照旧由视图处理。树卡的菜单和「停止并归档？」标成弹层。
- [x] 对话卡：⌃↩（运行中排队、没在跑时发送）声明成对话卡的快捷键；↩ 发送、⇧↩ 换行、Esc、↑ 照旧由输入框处理。提示语「↩ 插话 · ⌃↩ 排队 · Esc 停止」里的 ⌃↩ 从模型取。对话卡的下拉、弹层标成弹层。
- [x] 文件选择器：⌘↑ 上一级、⌘↓ 进去、⌘F 搜索、⇧⌘G 前往文件夹、⇧⌘H 主目录、⇧⌘. 显示隐藏文件、⇧⌘N 新建文件夹、⌘1 ⌘2 ⌘3 换看法，都声明成选择器弹层的快捷键；方向键、↩、Esc、直接打字照旧由视图处理。工具栏按钮的提示带上键（「显示隐藏文件 ⇧⌘.」「图标 ⌘1」……），「只有隐藏文件，⇧⌘. 显示」里的键从模型取。
- [x] 原来能用的键、行为都不变（已有的单测、组件测试、端到端、Mac 客户端测试照旧过）。

### 测试

- [x] 写法、匹配、`Mod`、编辑键、覆盖、显示的字有单测；分层、弹层拦截、文字框、覆盖、视图处理的键有工作台的组件测试；对话树、对话卡、文件选择器的键在各自的组件测试和端到端里走一遍。
- [x] `pnpm check:merge` 通过。

## 已定的默认

按推荐定的，维护者有不同意见直接改：

- **外壳的键还是只写 Mac 的键位**（`Meta+D` 这些）：0025 定了 Windows 的键位以后再定，免得 Ctrl+D 撞上终端。插件里 ⌘ 和 Ctrl 对应得很清楚的（⌘F、⌘⌫、⌘↑ 这些）写成 `Mod`。两个系统默认键完全不同时再给声明加「按系统分开写」。
- **「用到了」就是「声明了这个键」**：接住的那一层的命令这次没做成事（比如 ⌘. 时选中的对话没在跑），按键也不再往外走，跟内部引擎的客户端一样，不靠命令回报「做没做」。
- **页签里的弹层这次只拦外层，不声明自己的快捷键**：现在页签里的菜单、下拉只有方向键、↩、Esc、字母这些控件自己的键。要声明时再给弹层加。
- **交给视图处理的快捷键**：声明里不写命令，视图用 `useShortcut(id, 处理)` 接；视图没挂着（比如树在搜索时列表不在）就当这一层没声明这个键。要碰 DOM 的（菜单开在哪一行、把焦点放进搜索框）走这条，其余调模型命令。
- **覆盖表从哪来**：由入口交给工作台（`Workbench` 的 `keyboard.overrides`），这次是空的。存在哪个文件跟全局配置的设计一起定（已告诉三层配置的设计 `44fea461`）；Mac 客户端主进程到时读同一份。
- **方向键、↩、Esc、Tab、直接打字跳转不进模型**：它们是控件自己的操作方式，访达和内部引擎的客户端都不让改。
- **⌘F 在没声明它的卡里照浏览器的查找**：外壳没有全局的查找。
- **树卡作用在行上的四条、对话卡的 ⌃↩、选择器的键都是「焦点在这一层里哪儿都算」**：不再要求焦点正好在某一行、在输入框里。光标在文字框里时照上面的规则（单键和编辑文字的键归文字框），所以选择器搜索框里的 ⌘↑ ⌘↓ 是挪光标，⇧⌘. ⌘1 这些照样管用。
- **改名框也标成弹层**：对话树、对话卡的改名框开着时键只归它，⌘F、⌘. 这些不往外走（原来是改名框自己拦住所有键）。
- **拖动中、外壳的菜单和确认框开着时，页签内容那一层的键也截下、不做事**：原来只拦外壳自己的键。
- **显示的字照 Mac 菜单的顺序**：⌃⌥⇧⌘ 在前，所以「只有隐藏文件，⌘⇧. 显示」现在写成「⇧⌘.」。

## 设计

动到的公开接口：`sdk`（快捷键的写法和规则、组件和弹层的声明）、`ui`（按键分发、视图接快捷键、取显示的字、标弹层）、`workbench` 的 `Workbench` 参数。

### `@openatelier/sdk`

`shortcut.ts`（照旧不依赖任何东西，Mac 客户端主进程经 `@openatelier/sdk/shortcut` 拿它）：

```ts
type KeyboardPlatform = 'mac' | 'other';
type ShortcutLayer = 'global' | 'card' | 'content' | 'popup';
/** 用户改过的键：完整 id → 换成哪几个键；空数组是「不用」，没有这一项就用默认键。 */
type ShortcutOverrides = Readonly<Record<string, readonly string[]>>;
interface KeyboardSettings {
  platform: KeyboardPlatform;
  overrides: ShortcutOverrides;
}

/** 外壳的快捷键：名字 → 属于哪层、默认键。 */
const SHELL_SHORTCUTS: Record<ShellShortcut, { layer: 'global' | 'card'; keys: readonly string[] }>;
const SHELL_SHORTCUT_OWNER = 'shell';

function shortcutIdOf(owner: string, localId: string): string; // 'shell:closeTab'、'openatelier.agent-tree/tree:search'
function effectiveKeys(
  id: string,
  defaults: readonly string[],
  overrides: ShortcutOverrides,
): readonly string[];
function matchesShortcut(binding: string, press: KeyPress, platform?: KeyboardPlatform): boolean;
function resolveShortcut(binding: string, platform: KeyboardPlatform): string; // Mod 展开成 Meta 或 Ctrl
function isTextEditingKey(press: KeyPress, platform: KeyboardPlatform): boolean;
function hasCommandModifier(press: KeyPress): boolean;
function formatShortcut(binding: string, platform: KeyboardPlatform): string; // '⇧⌘.' / 'Ctrl+Shift+.'

/** 按键时焦点所在的一层；isBlocking 的是弹层。 */
interface ShortcutScope {
  layer: ShortcutLayer;
  isBlocking: boolean;
  bindings: readonly ShortcutBinding[];
}
interface ShortcutBinding {
  id: string;
  keys: readonly string[];
  run(): void;
}
/** 一次按键归谁：scopes 从里到外排。 */
function resolveKeyPress(
  scopes,
  press,
  context: { platform; isEditing },
): { kind: 'run'; binding } | { kind: 'swallow' } | { kind: 'pass' };
```

- 写法照 0025，多一个 `Mod`；`normalizeShortcut` 不展开 `Mod`，重复检查用 `resolveShortcut` 在两个系统上各展开一遍再比（`Mod+K` 和 `Meta+K` 在 Mac 上是同一个键）。写法里没有 `Mod` 时 `matchesShortcut` 可以不给系统（方向键、回车这些控件自己的键），写了 `Mod` 不给就报错。
- 去掉 `shellShortcutOf`、`isShellShortcut`：外壳的键不再特殊，工作台和两个全屏入口都按声明匹配。

`component.ts`、`overlays.ts`：

```ts
type ShortcutContribution<Specs> = {
  readonly id: string; // 在这个组件或弹层里唯一
  readonly title: DisplayText; // 设置页、按钮提示上的名字
  readonly keys: readonly string[]; // 默认键
} & ({ command; input } | {}); // 写了就调模型的命令；不写就交给视图的 useShortcut
```

`OverlaySpec` 多一个可选的 `shortcuts`，规则跟组件一样（两处共用 `assertShortcutContributions`）。

### `@openatelier/ui`（`shortcuts.tsx`）

- `ShortcutRoot`：页面上的按键分发。在 window 的捕获阶段拿到按键，向外壳要焦点所在的各层（`collectScopes(target, scopeOf)`），按 `resolveKeyPress` 的结果调命令、截下或放行。输入法正在组字、前面已经有人处理过的（`defaultPrevented`，比如浏览器页面的全屏键）不管。
- `ShortcutScopeProvider`：一个组件页签或插件弹层的快捷键登记成一层（外壳按 `scopeKey` 取）。
- `useShortcut(id, handler | undefined)`：视图接一条没写命令的快捷键；接着的时候这一层才算声明了它，给 `undefined` 是现在不接。
- `useShortcutLabel(id)`、`withShortcutLabel(名字, 键)`：按钮提示上的字。
- `shortcutPopupProps`、`isInShortcutPopup(target)`：标出、认出页签里组件自己画的弹层。
- `useKeyboardSettings()`：外壳按它算自己的快捷键。
- `StandaloneShortcutScope`：单独画一个视图时（视图的组件测试）自带分发，只有它这一层。

### `@openatelier/workbench`

- `WorkbenchProps` 多一个 `keyboard: KeyboardSettings`，由入口给（浏览器页面按 `navigator.platform` 认系统，Mac 客户端主进程按 `process.platform`）。
- `shortcuts/workbench-shortcuts.tsx`：最外面两层（插件弹层；外壳的菜单、确认框、拖动中）。画布那几层由 `canvas-shortcuts.tsx` 登记：焦点所在的卡里组件画的弹层 → 这张卡当前页签的组件 → 焦点卡 → 全局。替掉了原来 `CanvasShortcuts` 的捕获监听和卡片框的 `runShortcut`。

### 考虑过但没选的

- **照内部引擎的客户端用一张大表 + 「什么时候生效」的条件**：它没有插件，表是写死的；我们的组件、弹层是插件提供的，按层挂在各自的声明上，设置页按所属分组列出来。
- **外层优先、卡片不能用外壳的键**（0025 的做法）：维护者定了里层优先。
- **在冒泡阶段让视图先处理、外层再看 `defaultPrevented`**：声明了的键在哪一层处理就不确定了；改成声明的键统一在捕获阶段按层找，没声明的键视图照旧自己处理。
- **组件里再分小区域（「焦点在某一行上才算」）**：现有的键都能做成「焦点在这一层里就算、作用在选中的那一项上」，先不加这一级。

### 怎么验证

- `packages/sdk/src/shortcut.test.ts`、`sdk.test.ts`、`overlays.test.ts`：写法、`Mod`、匹配、编辑键、覆盖、显示的字、一次按键归哪一层；组件和弹层声明的校验。
- `packages/ui/src/shortcuts.test.tsx`、`packages/workbench/src/canvas/canvas-shortcuts.test.tsx`、`packages/workbench/src/overlay/plugin-overlay.test.tsx`、`packages/workbench/src/card/card-frame.test.tsx`：分层、弹层拦截、文字框、覆盖和「不用」、视图处理的键、全局和卡片的键（0025 原有的用例照旧）。
- 对话树、对话卡、文件选择器的单测、组件测试和端到端；`tests/desktop/shortcuts.spec.ts` 全屏和 ⌘W。

## 验收记录

`pnpm check:merge` 在分支上跑、合并时钩子核对，合并后的 WebKit 端到端和 Mac 客户端用 `pnpm check:last` 看。

| 验收标准                                         | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 声明：id、名字、默认键、命令或交给视图；完整 id  | `packages/sdk/src/sdk.test.ts`「没写命令的快捷键交给视图处理……」；`packages/sdk/src/shortcut.test.ts`「完整 id：外壳的写成 shell:<名字>……」                                                                                                                                                                                                                                                                                            |
| 外壳、组件、弹层同一种声明；外壳的键卡片也能声明 | `packages/sdk/src/shortcut.test.ts`「0025 那 7 组：全局的、作用在焦点卡上的各归一层」；`packages/sdk/src/sdk.test.ts`「外壳的键卡片也能声明……」；`packages/sdk/src/overlays.test.ts`「弹层也能声明快捷键……」                                                                                                                                                                                                                           |
| id、键重复，写法不对，命令不存在时报错           | `packages/sdk/src/sdk.test.ts`「菜单项 id 重复、快捷键 id 重复时报错」「快捷键写法不同、在某个系统上其实是同一个键时也算重复……」「菜单或快捷键指向不存在的命令时报错」；`packages/sdk/src/overlays.test.ts` 同上一条                                                                                                                                                                                                                   |
| `Mod`                                            | `packages/sdk/src/shortcut.test.ts`「Mod 在 Mac 上是 ⌘、别的系统上是 Ctrl……」「Mod 按系统认……」「写法里没有 Mod 的在哪个系统上都一样……」                                                                                                                                                                                                                                                                                               |
| 从里往外找，第一个声明了的接住                   | `packages/sdk/src/shortcut.test.ts`「从里往外找，第一个声明了这个键的那一层接住：里层盖住外层」「里层没声明就往外走；都没声明就照常交出去」；`packages/workbench/src/canvas/canvas-shortcuts.test.tsx`「焦点卡的组件声明了外壳的键：按下时归组件，外壳不再关页签」；`packages/ui/src/shortcuts.test.tsx`「焦点在范围里时按下它声明的键……」                                                                                             |
| 弹层拦住外层；拖动中、菜单开着时一样             | `packages/sdk/src/shortcut.test.ts`「弹层开着时它没声明的键不往外走……」；`packages/workbench/src/overlay/plugin-overlay.test.tsx`「弹层声明的快捷键开着时归它；它没声明的外壳的键截下、不做事」；`packages/workbench/src/canvas/canvas-shortcuts.test.tsx`「焦点在页签里标了弹层的元素里：外壳的键截下、不做事」「开着菜单时外壳的键不做事，但照样截下，不交给浏览器」；`packages/ui/src/shortcuts.test.tsx`「标了弹层的元素认得出来」 |
| 页签内容、焦点卡是哪张                           | `packages/workbench/src/card/card-frame.test.tsx`「在卡上按下就成了焦点卡……按 + - 调计数器的命令」；`packages/workbench/src/canvas/canvas-shortcuts.test.tsx`「⌘T 在焦点卡里加一个空白页签……」「没有焦点卡时 ⌘D 在眼前这一屏找空位放……」                                                                                                                                                                                               |
| 文字框里：单键、编辑文字的键归文字框             | `packages/sdk/src/shortcut.test.ts`「编辑文字的键」三条、「光标在文字框里：单键是打字、编辑文字的键归文字框……」；`packages/workbench/src/card/card-frame.test.tsx`「卡片的组合键在卡里的输入框里也生效，单键在输入框里照旧是打字」「在卡里的输入框打字时不触发快捷键」；`plugins/file-picker/src/client/views/picker-view.test.tsx`「⇧⌘. 切显示隐藏文件，光标在搜索框里也管用；⌘↑ 在搜索框里是挪光标，不换目录」                       |
| 输入法组字时不算                                 | `packages/workbench/src/canvas/canvas-shortcuts.test.tsx`「输入法正在组字时按的键不算快捷键」                                                                                                                                                                                                                                                                                                                                          |
| 全屏键盖不住                                     | `apps/web/src/window-full-screen.test.ts`（先装的监听截下并 `preventDefault`，分发看到 `defaultPrevented` 不再管）；Mac 客户端主进程在页面之前截下：`tests/desktop/shortcuts.spec.ts`                                                                                                                                                                                                                                                  |
| 覆盖表：换键、「不用」                           | `packages/sdk/src/shortcut.test.ts`「生效的键」两条；`packages/workbench/src/canvas/canvas-shortcuts.test.tsx`「覆盖表换了外壳的键：新键管用，旧键交回浏览器；设成「不用」的哪个键都不管用」；`packages/ui/src/shortcuts.test.tsx`「覆盖表里换了键：新键管用，旧键不管用了」                                                                                                                                                           |
| 显示用的字                                       | `packages/sdk/src/shortcut.test.ts`「显示用的字」两条；`packages/ui/src/shortcuts.test.tsx`「按钮提示上的字……」                                                                                                                                                                                                                                                                                                                        |
| 对话树卡的键                                     | `plugins/agent-tree/src/client/models/tree-keys.test.ts`「树卡声明的快捷键……」「按着 Shift 的回车和方向键……不在这张表里」；端到端 `tests/e2e/conversation-tree/tree.spec.ts`「搜索：⌘F 打开搜索框……」「新对话：……⇧⌘O……」「键盘：……⇧F10 打开这一行的菜单，按字母选、Esc 关」「归档在跑的：⌘⌫ 先问……」「在已归档视图里恢复：……⇧F10 再按 U……」                                                                                            |
| 对话卡的 ⌃↩ 和提示语                             | `plugins/chat/src/client/models/chat-keys.test.ts`「⌃↩ 是对话卡声明的快捷键（排队）……」；`plugins/chat/src/client/views/chat-view.test.tsx` 里运行中 ⌃↩ 排队、提示语「↩ 插话 · ⌃↩ 排队 · Esc 停止」的用例；端到端 `plugins/chat/e2e/chat-card.spec.ts` 的排队用例                                                                                                                                                                      |
| 文件选择器的键、按钮提示                         | `plugins/file-picker/src/client/models/key-table.test.ts`「选择器声明的快捷键」两条；`plugins/file-picker/src/client/views/picker-view.test.tsx`「⌘1 图标、⌘3 分栏、⌘2 回到列表……」「↓ 选中第一项……⌘↑ 上一级……」「工具栏按钮的提示带着快捷键，照 Mac 菜单的写法」「空目录、只有隐藏文件各写一句」；端到端 `tests/e2e/file-picker/picker-ui.spec.ts`「⌘F 搜索……」「打路径：……⌘⇧G 填上当前目录」「新建文件夹：⌘⇧N……」                    |
| 原来能用的键、行为不变                           | 上面各包原有的用例都没删、照旧过；改了断言的只有三处：对话树行上的键表（四条挪成声明）、对话卡输入框的 ⌃↩（挪成声明）、「只有隐藏文件」提示语里键的写法（⌘⇧. → ⇧⌘.）                                                                                                                                                                                                                                                                   |
| 浏览器页面按哪个系统认键                         | `apps/web/src/keyboard.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                        |
