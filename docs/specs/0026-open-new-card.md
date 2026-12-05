# 0026 打开时可以指定新开一张卡

> **状态：** 已完成
> **分支：** `feat/open-new-card`

## 背景

对话树卡要做「在新的对话卡中打开」（⇧↩、中键），跟浏览器「在新标签页中打开」一样。现在 `ctx.open.request` 只按发起页签的跳转规则定目标卡：规则是「新增后固定」就进固定住的那张，是「每次新增」也会先找画布上是不是已经开着同一个东西、开着就切过去。没有「这一次强制新开一张卡」的办法。

## 用户场景

1. 用户在对话树里选中一个对话按 ↩：照跳转规则，开进固定住的那张对话卡，或者切到已经开着它的卡。
2. 按 ⇧↩ 或者中键点它：总是新开一张对话卡放它，哪怕别处已经开着；之后再按 ↩，还是照原来的规则走。

## 验收标准

- [x] 打开请求可以带 `placement: 'new-card'`：这一次不看跳转规则，也不管画布上是不是已经开着同一个东西，总是新开一张卡，放法跟别的新开的卡一样（在眼前这一屏找空位）。
- [x] 这样打开不改发起页签的跳转规则，也不记「新增后固定」的目标卡；规则指定的卡不在了也不自动改规则。
- [x] 只读、没在 `opens` 里声明、没有组件能接时照旧拒；打开以后照旧交代 `reveal`、通知界面。
- [x] 不带 `placement`、或者带 `'rule'`，跟现在一样。

## 已定的默认

都按推荐定：

- **字段叫 `placement`，取值 `'rule' | 'new-card'`**：调用方可以直接写 `placement: isShift ? 'new-card' : 'rule'`；以后要「插到发起的卡旁边」这类放法时，往这个联合里加。
- **新卡的放法跟别的新开的卡一样**：在眼前这一屏找空位，不贴着发起的卡放。

## 设计

动到 `sdk` 的公开接口（`OpenRequest`）和 `client-core` 画布模型的 `openFromTab` 命令。

```ts
export interface OpenRequest {
  readonly kind: string;
  readonly target: JsonValue;
  readonly hints?: JsonValue | undefined;
  /** 打开到哪，不写就是 `'rule'`。 */
  readonly placement?: OpenPlacement | undefined;
}
export type OpenPlacement = 'rule' | 'new-card';
```

- `openFromTab` 的输入多一个可选的 `placement`，打开路由原样转过去。`'new-card'` 时跳过「定规则、找已经开着的、改规则」那几步，直接按新建卡片的规则开一张卡；有卡放大着照旧先还原。
- 放在请求里、不放在跳转规则里：这是用户这一次的操作（按了 ⇧↩），不是这个页签的长期设置。

**考虑过但没选的**：`ctx.open.requestInNewCard()` 另开一个方法——两个方法的拒绝、交代、通知都一样，只差定目标卡这一步，放成请求里的一个字段更直接。

## 验收记录

| 验收标准                  | 怎么验的                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 总是新开一张卡            | `open-delivery.test.ts`「固定住了目标卡、东西也已经开着，照样新开一张……」；`open-router.test.ts`「placement 是 new-card……」 |
| 不改规则、不记固定目标    | 同上两条；`open-delivery.test.ts`「规则指定的卡不在了也不改规则……」                                                         |
| 拒绝、reveal、通知照旧    | `open-router.test.ts`「placement 是 new-card……」（没声明的场景被拒、reveal 两次、事件 isNewCard）                           |
| 不带 placement 跟现在一样 | `open-delivery.test.ts`、`open-router.test.ts` 原有的用例都没改、都通过                                                     |
