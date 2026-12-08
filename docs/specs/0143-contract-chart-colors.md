# 0143 数据图的六种系列色进主题

> **状态：** 已完成
> **分支：** `feat/contract-chart-colors`

## 背景

对话内容显示（`plugins/chat-renderers`）会把回复里带数字的表格画成折线图、柱状图，六种系列色现在写死在它的视图里，是按深色的代码底调的。切到浅色，代码底变成 `#f6f8fa`，其中四种对比度掉到 3:1 以下（黄只有 1.9:1），线和柱看不清；而且写死的颜色过不了样式令牌门禁，这个插件的浅色适配（需求 0139）收不完。

颜色要跟着主题走，就得是主题的颜色令牌。可主题要给全所有颜色令牌（需求 0103），直接加六个必填的令牌，已经写好的第三方主题升级以后就登记不上了。所以这一份同时定下「后加的令牌主题可以不给」的规矩。

## 用户场景

1. 深色下，回复里的数据图跟现在一模一样。
2. 切到浅色，数据图的六种颜色换成浅色那一组，压在浅灰的代码底上照样看得清。
3. 装了一套不知道数据图的插件主题：数据图用同一种明暗的内置主题那一组颜色，主题照常能选、能用。
4. 插件主题给了自己的系列色：用它给的。

## 验收标准

- [x] `sdk` 的颜色令牌多出 `chart-1`～`chart-6`，样式里写 `var(--oa-chart-1)`…`var(--oa-chart-6)`，不管用的是哪套主题，页面上都有值。
- [x] 深色那组就是数据图现在写死的六个：`#338ced`、`#e76624`、`#00a888`、`#d28e05`、`#e24d8b`、`#0aac23`。
- [x] 浅色那组 `#257de0`、`#e6651f`、`#039f80`、`#be8103`、`#d66996`、`#008a17`。
- [x] 两套内置主题的六个系列色，压在代码底（`code-surface`）和卡片底（`island`）上的对比度都至少 3:1。
- [x] 主题可以不给 `chart-1`～`chart-6`：`defineTheme` 照样通过；用这套主题时，没给的取同一种明暗的内置主题那一份，给了的用它自己的；给了但不是颜色写法的照常报错。
- [x] 两套内置主题必须给全，包括可以不给的那几个。
- [x] 插件规范（`docs/plugins.md`）和需求 0103 里讲主题要给全令牌的地方写明这条例外。

## 设计

动到 `sdk`、`client-core` 的导出，按[协议变更](../development.md#协议变更)走。受影响的只有构造 `ResolvedAppearance` 的地方（`client-core` 的 `resolveAppearance`），插件不用改；数据图改用令牌是需求 0139 的事。

### 接口

```ts
/** 主题可以不给的颜色令牌：不给的用同一种明暗的内置主题那一份。0103 以后加的令牌都加在这里。 */
export const OPTIONAL_THEME_COLOR_NAMES = [
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'chart-6',
] as const;

/** 颜色令牌的名字，唯一来源：页面上总有这些变量；主题要给全，OPTIONAL_THEME_COLOR_NAMES 里的除外。 */
export declare const THEME_COLOR_NAMES: readonly ThemeColorName[]; // 原有的，加上 OPTIONAL_THEME_COLOR_NAMES

/** 整套颜色：每个令牌都有值。 */
export type ThemeColors = Readonly<Record<ThemeColorName, string>>;

/** 一套主题给的颜色：可以不给的那几个可以不给，其余都要给。 */
export type ThemeColorsInput = Readonly<
  Record<Exclude<ThemeColorName, OptionalThemeColorName>, string> &
    Partial<Record<OptionalThemeColorName, string>>
>;

export interface ThemeDefinition {
  // …
  readonly colors: ThemeColorsInput; // 原来是 ThemeColors
}

export interface ResolvedAppearance {
  readonly theme: ThemeDefinition;
  /** 贴到页面上的整套颜色：主题给的，加上它没给的可以不给的令牌（取同一种明暗的内置主题那一份）。 */
  readonly colors: ThemeColors; // 新加
  // …
}
```

- **补色在算外观时做**：`resolveAppearance` 按主题自己的明暗找内置主题，没给的令牌从那里取，放进 `ResolvedAppearance.colors`；拼 `:root` 的 `appearanceStyleText` 改读它。`theme` 还是登记的那个对象，不复制、不改，设置页拿它比 id、画缩略图都照旧。
- **按主题自己的明暗补，不按系统深浅**：一套深色主题在浅色系统下照样是深色的，补进来的也要是深色那一组。
- **内置主题给全由类型挡**：两套内置主题的 `colors` 写 `satisfies ThemeColors`，少一个编译就过不了；`resolveAppearance` 遇到内置主题没给全时报错（外壳的错，不是用户的）。
- **只有可以不给的才能不给**：其余令牌少了照旧当场报错，多了不认识的照旧报错，给了的值照旧查写法。以后再加令牌，加进 `OPTIONAL_THEME_COLOR_NAMES`，已有的主题不用跟着改。
- **六个按先后用，不轮换**：一张图最多 6 列数字（再多不切成图），系列颜色跟着列走；第 7 个不会出现，不用循环。

### 颜色怎么来的

由对话内容显示的负责人设计和验证：

- 深色那组就是数据图现在写死的六个，一个没改。
- 浅色那组从同一组色相出发，蓝、绿原值就过 3:1；橙、青绿、黄、品红原值在 `#f6f8fa` 上只有 2.7 / 2.4 / 1.9 / 2.4，保住 OKLCH 的色相和彩度、只往暗里挪亮度，挪到刚过 3.1:1。
- 按相邻两色查过：亮度在一个带里（深色 L 0.48～0.70，浅色 0.43～0.78）、彩度都不低于 0.10；红色盲、绿色盲模拟下相邻两色的色差最小 10.1（深色）、10.9（浅色），目标是 8 以上；正常视力下最小 21.1、18.1，下限 15。
- 图上有图例、悬停提示，还能切回表格，颜色不是唯一的辨认方式。

| 令牌      | 色相 | 深色      | 在 `#1e2227` / `#282c34` 上 | 浅色      | 在 `#f6f8fa` / `#ffffff` 上 |
| --------- | ---- | --------- | --------------------------- | --------- | --------------------------- |
| `chart-1` | 蓝   | `#338ced` | 4.66 / 4.08                 | `#257de0` | 3.88 / 4.13                 |
| `chart-2` | 橙   | `#e76624` | 4.82 / 4.22                 | `#e6651f` | 3.16 / 3.36                 |
| `chart-3` | 青绿 | `#00a888` | 5.30 / 4.64                 | `#039f80` | 3.14 / 3.35                 |
| `chart-4` | 黄   | `#d28e05` | 5.80 / 5.07                 | `#be8103` | 3.12 / 3.32                 |
| `chart-5` | 品红 | `#e24d8b` | 4.32 / 3.78                 | `#d66996` | 3.12 / 3.32                 |
| `chart-6` | 绿   | `#0aac23` | 5.28 / 4.63                 | `#008a17` | 4.24 / 4.52                 |

### 考虑过、没选的

- 六个令牌直接必填：已经写好的第三方主题升级以后全都登记不上。
- 在 `defineTheme` 里补：`sdk` 不放颜色值，内置主题的数据在 `client-core`；而且补进去以后，主题对象就不是插件交来的那一份了。
- 补到登记表里（登记时就补全）：要先登记内置主题才能补，登记的先后成了暗规矩；内置主题换了值，已登记的不会跟着变。
- `ResolvedAppearance.theme` 换成补好颜色的一份新对象：设置页和测试拿它跟登记的主题比是不是同一套，会对不上。
- 由用的地方自己兜底（`var(--oa-chart-1, #338ced)`）：每个用的地方都要写一份兜底值，换主题时兜底值又跟不上。

### 怎么验证

- `packages/client-core/src/appearance/themes/define-theme.test.ts`：不给六个照样过，给了错的报出是哪一个。
- `packages/client-core/src/appearance/resolve-appearance.test.ts`：插件主题没给的取同一种明暗的内置主题那一份、给了的用自己的、按主题的明暗补不按系统深浅。
- `packages/client-core/src/appearance/themes/themes.test.ts`：两套内置主题的六个系列色在代码底和卡片底上的对比度。
- `packages/client-core/src/appearance/appearance-style.test.ts`：拼出来的 `:root` 里每个颜色令牌都有，含六个系列色。
- 类型检查：内置主题少一个令牌编译不过。

## 验收记录

| 验收标准                           | 怎么验的                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 六个令牌，页面上总有值             | `packages/client-core/src/appearance/appearance-style.test.ts`「有 color-scheme、每个颜色和阴影…」逐个查 `THEME_COLOR_NAMES`（含 `chart-1`～`chart-6`）都拼进了 `:root`；`resolve-appearance.test.ts`「插件主题没给可以不给的令牌…（需求 0143）」查补完以后六个都有值；端到端 `tests/e2e/appearance/shell-tokens.spec.ts` 的记号色把六个一起换掉，照样通过 |
| 深色那组就是原来写死的六个         | `packages/client-core/src/appearance/themes/dark.ts` 的六个值跟 `plugins/chat-renderers/src/client/views/data-chart.tsx` 的 `SERIES_COLORS` 逐个对过，一样                                                                                                                                                                                                 |
| 浅色那组                           | `packages/client-core/src/appearance/themes/light.ts`，值照「颜色怎么来的」那张表                                                                                                                                                                                                                                                                          |
| 对比度至少 3:1                     | `packages/client-core/src/appearance/themes/themes.test.ts`「$id：每一对的对比度够」多了 12 对（六个系列色各压在 `code-surface`、`island` 上），两套都过                                                                                                                                                                                                   |
| 可以不给、给了用自己的、写错照常报 | `themes/define-theme.test.ts`「可以不给的令牌（数据图系列色）不给照样过；给了照常查写法（需求 0143）」；`resolve-appearance.test.ts`「插件主题没给可以不给的令牌…给了的用自己的（需求 0143）」「补色按主题自己的明暗…不看系统深浅」                                                                                                                        |
| 内置主题必须给全                   | 两套内置主题的 `colors` 写 `satisfies ThemeColors`，少一个类型检查不过；`themes.test.ts` 的对比度用例取不到值会报「内置主题没给」；`resolveAppearance` 遇到内置主题没给全报错                                                                                                                                                                              |
| 文档写明例外                       | `docs/plugins.md`「能注册到哪些位置」的主题一行；需求 0103 的「已定的默认」和「令牌」一节加了数据图一行                                                                                                                                                                                                                                                    |

另外：分支上 `pnpm check:quick` 全量通过；Chromium 端到端 `tests/e2e/appearance`、`tests/e2e/settings`、`tests/e2e/web-entry.spec.ts` 通过。
