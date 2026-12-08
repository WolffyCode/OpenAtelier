# 0152 打开的一方给场景起显示名

> **状态：** 已完成
> **分支：** `feat/contract-open-titles`

## 背景

联动设置重做以后，一个功能是「哪个页签的哪种打开」。面板列出这些功能、画布连线标出它们时，现在只能写接收它的卡片类型的名字，找不到就写场景 id（`openatelier.core/agent`）。场景 id 不是给人看的；同一个页签会打开两种东西、都进同一类卡的时候（agent对话框「分叉对话」和别处「点开对话」都进 agent对话框），按接收方的名字也分不开。

打开的一方最清楚这是什么动作。这一份让组件在 `opens` 里给每种场景写显示名和图标；面板怎么用、取不到时怎么退，由联动面板（需求 0128）按这里的说明做。

## 用户场景

1. 目录树的联动设置里，那一行写「点开文件」，不写「openatelier.files/file」。
2. 一个页签会打开两种东西：两行各写各的动作名，一眼分得开。
3. 插件没写显示名：面板写接收它的组件、卡片类型的名字，都没有时写「打开别的内容」，不写场景 id。

## 验收标准

- [x] `sdk` 的 `OpenDefault` 里画布上用的两种（`new`、`bound`）多两项可选的 `title`（`DisplayText`）和 `icon`（图标名），类型名是 `OpenLabel`，从 `sdk` 导出。
- [x] `defineComponent` 查它们：`title` 是空的、只有空白的、某种语言那一份是空的、不是文字的，`icon` 是空的、不是字符串的，设置里往右开的（`next`）写了这两项的，都报错，错误信息里带上组件和场景。写对的原样留着。
- [x] 目录树（`plugins/files`）的 `FILE_SCENE` 写上 `title`「点开文件」（英文 Open file）。agent对话树、agent对话框的那一行由各自负责人加。
- [x] `docs/plugins.md` 写明这两项给谁看、不写时外壳怎么退。

## 设计

动到 `sdk` 的导出，按[协议变更](../development.md#协议变更)走。只加可选字段，现有的 `opens` 不用改。插件接口级别照需求 0142 定的规矩，第一次合到 beta 之前不加。

```ts
/** 画布上用的出厂跳转能带的显示名（需求 0152）。 */
export interface OpenLabel {
  /** 这种打开叫什么，写成动作：「点开文件」「分叉对话」。不能是空的。 */
  readonly title?: DisplayText;
  /** 图标名，见 `@openatelier/ui` 的图标表；不写、或者图标表里认不出时用接收它的卡片类型的。 */
  readonly icon?: string;
}

export type OpenDefault =
  | ({ readonly target: 'new' } & OpenLabel)
  | ({ readonly target: 'bound'; readonly group?: string } & OpenLabel)
  | { readonly target: 'next'; readonly width?: SettingsCardWidth };
```

- **写在打开的一方**：同一个场景可以由好几个组件发（对话树「点开对话」、对话框「分叉对话」都发 `AGENT_SCENE`），动作名随发的一方变，所以跟着 `opens` 的那一项走，不登记在场景上。
- **写成动作，不写成东西**：接收方的名字已经说了「开到什么卡」，这里补的是「怎么打开的」。
- **`next` 不能写**：设置里往右开的不出现在联动设置里，写了也没人看，写了就是写错了。类型挡得住用 TypeScript 写的插件，`defineComponent` 再查一遍挡别的。
- **取不到时怎么退由外壳定**：接收它的组件的 `name` → 卡片类型的名字 →「打开别的内容」，不显示场景 id。`icon` 在 `sdk` 里只查不是空的（`sdk` 拿不到 `ui` 的图标表），图标表里认不出的名字按没写处理。这是联动面板的事（需求 0128），`sdk` 只在注释和 `docs/plugins.md` 里说明。

### 考虑过、没选的

- **在场景上登记显示名**（像 `AGENT_SCENE` 那样由定义场景的一方给）：同一个场景由不同的组件发时动作不一样，登记在场景上就只能有一个名字。
- **`title` 写成必填**：现有的插件都得改，而接收方的名字在多数情况下已经够用；只在要分开的地方写就行。

### 怎么验证

- `packages/sdk/src/sdk.test.ts`「画布上用的两种能带显示名和图标，原样留着（需求 0152）」「显示名空的、形状不对，图标空的，设置里往右开的写了显示名：报错（需求 0152）」。
- 目录树的声明在加载时经 `defineComponent` 查过，`plugins/files` 的单测和端到端照跑。

## 验收记录

| 验收标准                        | 怎么验的                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OpenLabel` 两项，从 `sdk` 导出 | `packages/sdk/src/open.ts`、`index.ts`；`sdk.test.ts`「画布上用的两种能带显示名和图标，原样留着（需求 0152）」：字符串和每种语言一份的 `title`、`icon` 都原样留着                                                                                                                                                                                     |
| `defineComponent` 查写法        | `sdk.test.ts`「显示名空的、形状不对，图标空的，设置里往右开的写了显示名：报错（需求 0152）」：只有空白、英文那份是空的、写成数字、图标空的、`next` 写了 `title`，五种都报错                                                                                                                                                                           |
| 目录树写「点开文件」            | `plugins/files/src/client/components.ts`、`plugins/files/i18n/messages.ts`；插件加载时 `defineComponent` 查过，`plugins/files` 的单测、`tests/e2e/file-tree` 照过                                                                                                                                                                                     |
| `docs/plugins.md` 写明          | `docs/plugins.md`「打开场景」一节                                                                                                                                                                                                                                                                                                                     |
| agent对话框写「分叉对话」       | 分支 `feat/chat-open-title`：`plugins/chat` 的 `AGENT_SCENE` 写上 `title`「分叉对话」（英文 Fork conversation）；页签菜单里的改名跟着改叫「重命名对话…」，跟外壳的「重命名页签…」分开，改名输入框叫「对话的名字」，旧名一处不留；`components.test.ts`「分叉出去的那种打开叫『分叉对话』…（需求 0152）」守着，`chat-card.spec.ts` 右键菜单那条按新名找 |

另外：分支上 `pnpm check:quick` 全量通过；Chromium 端到端 `tests/e2e/file-tree`、`tests/e2e/canvas-shell/open-routing.spec.ts`、`tests/e2e/web-entry.spec.ts` 通过。
