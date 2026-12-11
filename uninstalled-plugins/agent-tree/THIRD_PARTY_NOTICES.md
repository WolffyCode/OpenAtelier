# 第三方声明

## Claude、Codex 的图标

agent对话树在对话行首标「这个对话用的是哪个 CLI」的两个图形（`src/client/views/cli-icons.tsx`），路径数据原样取自 [LobeHub 图标库](https://github.com/lobehub/lobe-icons)（npm 包 `@lobehub/icons`）提交 `d832e82925e4cb01164d5b357ad7685853a0b3f8` 里的两个单色图标：

- `src/Claude/components/Mono.tsx`（Claude）
- `src/OpenAI/components/Mono.tsx`（Codex 用的 OpenAI 标志）

我们是从内部引擎的上游项目（提交 `32496c48`）拿到这两段路径的，它也是从 LobeHub 拷的，路径逐字节相同。

**改动。** 把 React 组件改写成这里的 `svg`；颜色从「调用方传进来的颜色」改成品牌原色（见下面「颜色」）。路径数据没有改。

**许可。** 按 LobeHub 的 MIT 许可使用，它的许可全文如下：

```text
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**商标。** Claude 的图形是 Anthropic, PBC 的商标；Codex 这里用的是 OpenAI 的标志，是 OpenAI 的商标。这里只用来标识一个对话用的是哪个 CLI，不代表 Anthropic、OpenAI 认可或赞助本软件，本软件跟它们也没有合作关系。

**跟官方文件的差别。**

- Claude：跟 claude.ai 的官方图标（`https://claude.ai/favicon.svg`）是同一个星芒，只差留白（两份各按自己的外框缩放到一样大，填色像素的交并比 0.996；官方文件四边各留了约 2.5% 的空白）。
- Codex：是 LobeHub 的旧版 OpenAI 图标，跟 OpenAI 现行官方图标包（`https://cdn.openai.com/brand/openai-logos.zip`）里 Blossom 的路径不同。官方文件按 OpenAI 的品牌条款提供，不是开源许可。

**颜色。** 用品牌原色，不随主题改色：Claude 是橙色 `#D97757`（claude.ai 官方图标的 `fill`）；OpenAI 的标志按底色选官方给的两版，深色主题用白版（`#ffffff`），浅色主题用黑版（`#000000`）。

**撤掉。** 只改 `cli-icons.tsx` 里的 `CLI_ICONS` 一处：删掉哪个 CLI，它的对话行首就回到通用的机器人图标；这一段声明里对应的内容一起删。
