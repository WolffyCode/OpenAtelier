# 第三方声明

## Claude、Codex 的图标

agent对话树在对话行首标「这个对话用的是哪个 CLI」的两个图形，在 `src/client/views/cli-icons.tsx`。

**来源。** 路径数据原样取自 [Paseo](https://github.com/getpaseo/paseo) 提交 `32496c489e54845b1b7ae8e57735067278b7c440` 的两个文件：

- `packages/app/src/components/icons/claude-icon.tsx`（Claude）
- `packages/app/src/components/icons/codex-icon.tsx`（Codex）

**改动。** 把 react-native-svg 的组件改写成网页的 `svg`；颜色从「调用方传进来的颜色」改成品牌原色（见下面「颜色」）。路径数据没有改。

**许可。** Paseo 按 Apache License 2.0 发布，版权声明是：

```text
Copyright (c) 2025-present Mohamed Boudra
```

Apache License 2.0 的全文跟本仓库根目录的 `LICENSE` 是同一份。Paseo 没有 NOTICE 文件。Paseo 的 `LICENSE` 同时写明：

```text
Third-party components incorporated into Paseo remain licensed under
the licenses provided by their respective copyright holders.
```

这两个图形画的是别家的标志，见下面「商标」。

**商标。** Claude 的图形是 Anthropic, PBC 的商标；Codex 这里用的是 OpenAI 的标志，是 OpenAI 的商标。这里只用来标识一个对话用的是哪个 CLI，不代表 Anthropic、OpenAI 认可或赞助本软件，本软件跟它们也没有合作关系。

**跟官方文件的差别。**

- Claude：跟 claude.ai 的官方图标（`https://claude.ai/favicon.svg`）是同一个星芒，只差留白。
- Codex：是 Paseo 里的旧版路径，跟 OpenAI 现行官方图标包（`https://cdn.openai.com/brand/openai-logos.zip`）里 Blossom 的路径不同。官方文件按 OpenAI 的品牌条款提供，不是开源许可。

**颜色。** 用品牌原色，不随主题改色：Claude 是橙色 `#D97757`（claude.ai 官方图标的颜色）；OpenAI 的标志按底色选官方给的两版，深色主题用白版（`#ffffff`），浅色主题用黑版（`#000000`）。

**撤掉。** 只改 `cli-icons.tsx` 里的 `CLI_ICONS` 一处：删掉哪个 CLI，它的对话行首就回到通用的机器人图标。
