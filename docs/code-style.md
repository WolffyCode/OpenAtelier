# 编程规范

目标是不管换哪个人、哪个 AI 来写，写出来的代码都一样。每条规则后面都标了它是怎么保证的：

- 〔门禁〕由格式化、lint、类型检查或检查脚本强制，写错了 `pnpm check` 会失败，合并时的钩子也会拦下。括号里是规则名，lint 配置在 `.oxlintrc.json`，自定义规则在 `scripts/lint-rules/plugin.ts`。
- 〔自查〕机器查不了，合并前按[自查清单](development.md#合并前自查)逐条对照。

## 总则：改在根上

写错了、要重写的时候，直接在原处改对，删掉旧写法。不保留旧的再加一层映射、兼容或修正去圆它，代码、文案、配置都一样。确实有历史包袱改不了源头时，先在需求文档里说明原因。〔自查〕

## 格式

格式全由 Prettier 决定：单引号、行宽 100，其余用 Prettier 的默认值。提交时自动格式化，不用手动调。〔门禁：Prettier〕

## 函数内部

**1. 逻辑展开写，不写一行流。** 多步逻辑不塞进一行：不写嵌套的三元表达式，`if` 一律带花括号。一层、不嵌套的三元表达式可以用。〔门禁：`no-nested-ternary`、`curly`〕

```ts
// ❌
const label = isBill ? (type === 3 ? '按钮' : '输入框') : '表格';
// ✅
if (!isBill) {
  return '表格';
}
return type === BUTTON_TYPE ? '按钮' : '输入框';
```

**2. 名字要自解释。** 读到名字就知道里面装的是什么：集合用复数，不写 `a`、`tmp`、`data1`、`flag` 这类名字，不自造缩写。布尔值以 `is`、`has`、`can`、`should` 开头，常量用 `IS_` 这类大写前缀。〔布尔命名是门禁：`openatelier/boolean-naming`，它能查出显式标成 `boolean`、或者一看就是布尔值的变量、参数、属性；其余是自查〕

```ts
// ❌
const f = check(user);
// ✅
const isFieldEditable = checkFieldEditability(currentField);
```

**3. 一个函数只做一件事。** 函数名说做什么，函数体就只做这一件。名字里出现「和」（比如「校验和保存」），就拆成两个。以一屏之内为准。〔部分门禁：函数最多 60 行（`max-lines-per-function`）、圈复杂度最多 10（`complexity`）；其余自查〕

**4. 提前返回，不堆嵌套。** 边界情况先挡掉、直接返回，主逻辑顶格写。〔门禁：嵌套最多 3 层（`max-depth`）、`no-else-return`、`no-lonely-if`〕

```ts
// ❌
if (card) {
  if (card.tabs.length > 0) {
    // 主逻辑埋在两层里
  }
}
// ✅
if (card === undefined || card.tabs.length === 0) {
  return [];
}
// 主逻辑
```

**5. 不写魔法值。** 数字和字符串不直接出现在逻辑里，起一个有名字的常量。`0`、`1`、`-1`、数组下标、默认参数值可以直接写。〔数字是门禁：`no-magic-numbers`；字符串是自查〕

**6. 复杂条件先起名。** 由几部分组成的条件，先算成一个有名字的布尔变量，再拿去判断。〔自查〕

```ts
// ❌
if ((status === DRAFT || status === PENDING) && node.children.length > 0 && context.isEditing) {
}
// ✅
const isContainerInDraft = status === DRAFT || status === PENDING;
const hasChildren = node.children.length > 0;
if (isContainerInDraft && hasChildren && context.isEditing) {
}
```

**7. 注释只写为什么。** 代码自己能说清楚的不注释（`// 获取用户` 是废话）。要写的是：为什么这样做、为什么不那样做、依据在哪。不强求每个函数都有文档注释，不显然的才写。死代码直接删，不注释掉留着。〔自查〕

**8. 异常不许吞。** `catch` 住了就要有下文：要么往上抛，要么用到这个错误（记日志、转成返回值），要么写注释说明为什么可以忽略。〔门禁：`no-empty`、`openatelier/catch-must-handle`〕

```ts
// ❌
try {
  await loadLayout();
} catch {}
// ✅
try {
  await loadLayout();
} catch (error) {
  throw new Error('画布布局读不出来', { cause: error });
}
```

**9. 复制粘贴不超过两次。** 同一段逻辑出现第三处时，必须提炼成函数或常量。〔门禁：重复检测（jscpd）发现 10 行、70 个词法单元以上的重复块就报错，这比「两次」更严；完全相同的函数由 `sonarjs/no-identical-functions` 报〕

## 函数之间

**10. 封装要换来一个概念，而不只是切出一个步骤。** 一段代码值得独立成函数，至少要满足一条：名字能完整概括函数体的领域概念（比如 `normalizeCardLayout`，而不是 `step2` 或 `prepareData` 这种流程标签）；有两处以上在调用；它是一条需要单独测试的纯规则。都不满足，就留在调用方顺序写。跳进一个函数，看完三五行又得跳回来，就是拆得太碎了。〔自查〕

**11. 只有一处调用的提取，要有额外理由。** 理由只限两种：需要单独测试，或者这段自成一个概念而调用方已经长到读不完。调用方退化成一路转调、自己没有逻辑的目录，是封装过度的信号。〔自查〕

**12. 参数最多 3 个。** 拆出去的函数要传 4 个以上参数，或者要把一堆局部变量搬过去，说明它本来就长在调用方身上，放回去；参数确实多，就收进一个对象。〔门禁：`max-params`〕

**13. 不写只转调的包装。** 函数体只是原样转调另一个函数、不加任何逻辑，就删掉这一层，直接调。接口适配和统一的收口点除外。〔自查〕

## 模块之间

**14. 先定边界，再写实现。** 导出的函数和类型是模块的承诺：入参、出参、作用范围要完整、稳定，入参在边界上校验。可见性从最小开始，能不导出就不导出。〔部分门禁：没人用的导出、文件、依赖由 knip 报出来；其余自查〕

**15. 模块之间只走公开入口。** 用别的包的东西，只能从它的包名导入它导出的内容；不用相对路径跨进别的包，不导入包内部的文件。〔门禁：依赖边界检查（`scripts/check-dependencies.ts`），以及 TypeScript 按 `exports` 解析〕

**16. 每样东西只有一个归属。** 功能、数据、常量都只有一个归属地，由它提供访问入口，别人通过它拿。问「这个该去哪找」，答案必须唯一。同一个常量两个地方各写一份、工具函数到处复制，都不行。〔部分门禁：重复检测；其余自查〕

## TypeScript

- **严格模式全开**，另外开了 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride`、`noImplicitReturns`。〔门禁：tsc〕
- **不用 `any`，不断言成 `unknown` 再转，不用非空断言 `!`。** 拿到不确定的值，在边界上校验；类型确实收窄不了，写注释说明为什么。〔门禁：`typescript/no-explicit-any`、`openatelier/no-unknown-cast`、`typescript/no-non-null-assertion`〕
- **只用可以直接擦除的语法：** 不用 `enum`、`namespace`、构造函数参数属性，枚举用 `as const` 对象加联合类型。这样源码不经编译，就能直接在 Node 里跑。〔门禁：`erasableSyntaxOnly`〕
- **类型的导入写 `import type`**，相对路径的导入写全扩展名（`./card.ts`），只用具名导出。〔门禁：`verbatimModuleSyntax`、`import/extensions`、`import/no-default-export`〕
- **联合类型的 `switch` 要穷尽**；Promise 不许悬空，要么 `await`，要么交给明确的错误处理。〔门禁：`typescript/switch-exhaustiveness-check`、`typescript/no-floating-promises`〕
- **跨进程、跨包传递的不透明 id 用品牌类型**，不用裸 `string`。〔自查〕
- **配置错了尽早大声报错**：能在加载时发现的，加载时就报；不悄悄跳过找不到的引用。〔自查〕

## 运行环境

- **纯逻辑不碰平台。** `protocol`、`config`、`sdk`、`client-core`，以及插件的 `shared/` 和 `client/models/`，要能同时在浏览器、Node 和以后的手机里跑：不用 Node 的模块和全局变量，不用 DOM，不依赖 React。〔门禁：这些目录在类型检查时不带 DOM 和 Node 的类型；lint 禁用 `node:*` 模块、Node 全局变量和 React〕
- **界面代码不碰 Node。** 要用本机能力，走平台能力接口。〔门禁：`no-restricted-imports`、`no-restricted-globals`〕
- **不用 iframe。** 〔自查〕

## cordis 插件

- **注册都是可撤销的副作用**：往注册表里加东西，都经 `ctx` 的副作用接口，注册函数返回撤销函数，插件卸载、热重载时自动撤掉。〔自查〕
- **事件声明写明分发方式**（广播、bail、waterfall），waterfall 的监听者要调 `next()` 才会往下传。〔自查〕

## 界面

- **模型和视图分开。** 卡片组件 = 标准模型（`client/models/`，不依赖 React）+ 只负责画的视图（`client/views/`）。〔部分门禁：模型目录禁用 React〕
- **界面文案走字典**，不写死在组件里；中文和英文都要有。字典用 `@openatelier/sdk` 的 `defineMessages` 定义，两种语言的键必须一样；视图里用 `@openatelier/ui` 的 `useText` 取当前语言的那一份。〔门禁：JSX 里的字符串字面量由 `react/jsx-no-literals` 拦下，属性也算，模板字符串也算；两种语言的键由类型检查〕
- **样式用 CSS Modules**：每个组件一个 `*.module.css`，写 `className={styles.card}`；几个类名拼起来用 `@openatelier/ui` 的 `joinClassNames`。`role`、`type` 这类固定的属性值先起常量再用。全局样式只有 `@openatelier/ui/theme.css` 里不随外观变的常量（间距、圆角、动效）和全局规则。〔部分门禁：同上，JSX 里写不了字符串字面量〕
- **颜色、字号只用外观令牌**：颜色写 `var(--oa-<名字>)`（名字按用在哪起，清单是 `@openatelier/sdk` 的 `THEME_COLOR_NAMES`），字号写 `var(--oa-text-…)`，行高 `var(--oa-row-compact)`、`var(--oa-row)`，字族 `var(--oa-font-ui)`、`var(--oa-font-code)`；这些由外观运行时按主题和用户设置贴到页面上，写死的值换主题、改字号时跟不上。图形里的字这类确实不该跟主题、字号变的，同一行写 `/* style-tokens: <理由> */` 放行，理由不能空。〔门禁：`pnpm check:style-tokens`（`scripts/check-style-tokens.ts`）；还没收完的文件记在 `scripts/style-tokens-baseline.json`，只许往下降，收完一批跑 `pnpm check:style-tokens --lower-baseline` 把基线改小（需求 0103）〕
- **CSS 模块里没有的类不许用**：`import styles from './x.module.css'` 以后用的 `styles.foo`、`styles['foo']`，`x.module.css` 里得真有 `.foo`（或叫 `foo` 的 `@keyframes`）；用了不存在的类拿到的是 `undefined`，那块界面默默没了样式。删样式之前先搜谁还在用。〔门禁：`pnpm check:css-modules`（`scripts/check-css-modules.ts`），全仓库一处对不上就挂（需求 0223）〕
- **模型的 `create` 两个参数都写类型注解**（`create(ctx: Context, params: Params)`），否则推不出状态的类型。〔门禁：tsc，命令实现里的 `getState()` 会变成 `unknown`〕

## shell 脚本

- **能用 TS 写的不写 shell。** 只有跑在应用外面、Node 用不上的才写（比如换包脚本：换包时应用包本身正被挪走），用 POSIX `sh`。〔自查〕
- **开头 `set -u`，变量一律写成 `${变量}`**：`$变量` 后面紧跟中文时 bash 会把中文当成变量名的一部分，`set -u` 下正好在半中间退出。〔门禁：`pnpm check:shell`（`scripts/check-shell-scripts.ts`），还查 `sh -n` 语法（需求 0226）〕

## 日志

用 logger，不直接打控制台。入口进程在 logger 建起来之前、以及仓库脚本，可以直接写控制台。〔门禁：`no-console`〕

## 公开包的文档

`protocol`、`sdk`、`client-core` 的每个导出都要有 JSDoc（`/** … */`），写清契约里不显然的部分：入参的要求、返回什么、什么时候抛错、谁负责清理。〔门禁：`openatelier/require-export-jsdoc`〕

## 名字

命令行这类对外的命令要到 V6 才做，对外命令名的规范到时跟命令集合一起定；给 agent 用的 MCP 在 V2 做，工具名到时跟 MCP 一起定。在那之前，下面这些名字只要求在仓库内部写法一致，让几个人或几个 agent 同时写出来的东西风格一样。〔部分门禁：`pnpm check:plugins` 检查插件 id、目录名、组件类型字面量和清单声明；其余命名靠自查〕

| 用在哪              | 写法                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 给人看的地方        | `OpenAtelier`                                                                                                                                           |
| 机器用的标识        | 全小写 `openatelier`；不写 `open-atelier`、`openAtelier`、`Open Atelier`                                                                                |
| npm 包              | `@openatelier/<名字>`，全部 `private: true`；插件包是 `@openatelier/plugin-<名字>`                                                                      |
| 插件 id             | `<作者>.<名字>`，全小写、用短横线连词，比如 `openatelier.files`、`alice.req-board`                                                                      |
| 组件和模型的类型 id | `<插件 id>/<名字>`，比如 `openatelier.files/tree`；核心自带的用保留的 `openatelier.core/<名字>`，比如 `openatelier.core/canvas`                         |
| 模型命令            | 动词开头的小驼峰，比如 `setFilter`、`goTo`                                                                                                              |
| 后台服务命令 id     | `<服务名>.<命令>`，服务名就是 `ctx.` 后面那段，比如 `agents.send`、`terminal.create`；第三方插件的服务前面加插件 id，比如 `alice.req-board/board.parse` |
| 命令和服务的参数    | 同一个意思只用一个名字：文件路径 `path`、行号 `line`、host 的 id `hostId`；新出现的概念先看已有的命令里叫什么                                           |
| 对话条目类型        | `<大类>.<小类>`，比如 `message.assistant`、`tool.edit`；插件自定义的是 `custom:<插件 id>/<名字>`                                                        |
| 环境变量            | 以 `OPENATELIER_` 开头，比如 `OPENATELIER_HOME`                                                                                                         |

**内部引擎的名字只许出现在 `plugins/engine` 里。** host 内部跑 agent 的那个第三方引擎，它的名字只在引擎插件里出现：引入它的包、启动它要设的环境变量，以及由此带出来、绕不开的（引擎配置里它自己的键、插件清单的文件名、插件自己的 README）。我们别的代码、配置、界面文案、日志、对外接口、文档都不写它，文档里说「内部引擎」。〔门禁：引擎名门禁（`scripts/check-engine-name.ts`，`pnpm check:engine-name`），扫仓库里每个文件的路径和内容，不分大小写；引擎的名字由引擎插件在 `package.json` 的 `openatelier.engine` 里声明，放行清单写在门禁脚本里（需求 0015）〕

引擎插件里自己起的名字（服务名、变量名、日志、标签）也不用引擎的名字，只有上面那几处绕不开的才写。〔自查：门禁放行了整个 `plugins/engine`，查不出这一条〕

## 语言

- 文档、代码注释、提交信息的描述部分用中文；标识符用英文。
- 界面文案中文、英文两种都要有，都走字典。
