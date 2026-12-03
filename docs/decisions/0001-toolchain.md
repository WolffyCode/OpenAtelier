# 0001 工具链：TypeScript 7、oxlint、Prettier

> **状态：** 有效

## 决定

- 类型检查用 TypeScript 7（Go 实现的原生版本）。
- lint 用 oxlint，打开类型感知规则；我们自己的规则写成 oxlint 的 JS 插件（`scripts/lint-rules/plugin.ts`），再借用 `eslint-plugin-sonarjs` 的个别规则。
- 格式化用 Prettier。
- 没人用的导出和依赖用 knip 查，重复代码用 jscpd 查，密钥用 secretlint 扫。
- 测试用 Vitest（单测，浏览器项目和 Node 项目）和 Playwright Test（浏览器端到端、Mac 客户端）。

## 为什么

- **TypeScript 7 是原生实现，官方给的数据是比 6 快十倍左右**，可以放心放进每次推送和合并的检查里。搭骨架时四个类型检查程序加起来 0.4 秒；代码多起来以后，以实测为准。
- **ESLint 生态里的类型感知规则（typescript-eslint）只支持到 TypeScript 6.0。** 选 ESLint 就得停在 TypeScript 6.0；oxlint 的类型感知规则基于 TypeScript 7，没有这个限制，速度也快。
- **oxlint 缺的规则用自定义规则和脚本补上：** 它没有 `naming-convention` 和 `require-jsdoc`，所以布尔命名、公开导出要写 JSDoc 由 `openatelier/boolean-naming`、`openatelier/require-export-jsdoc` 承担。
- **oxfmt 还没到 1.0**，格式化先用成熟的 Prettier。

## 放弃了什么

- ESLint + typescript-eslint：规则最全，但要停在 TypeScript 6.0，lint 也慢。
- oxfmt：等它稳定后可以再评估，换的时候整个仓库重新格式化一次。

## 什么时候重新考虑

- typescript-eslint 支持 TypeScript 7，而我们又需要它独有的规则时。
- oxfmt 发布 1.0 时。
