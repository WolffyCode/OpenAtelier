# OpenAtelier

把 AI agent 和代码编辑器放在同一张画布上的桌面应用。

整个界面是一张向右无限延伸的卡片画布：agent对话树、agent对话框、文件树、编辑器、改动审阅、终端、浏览器都是卡片，所有卡片由插件提供，用户可以自己组合出新的卡片。

**状态：早期开发中，还没有可以运行的版本。**

## 参与开发

需要 Node 24.20 或更高版本，以及 Corepack 提供的 pnpm：

```sh
corepack enable
pnpm install
pnpm exec playwright install chromium webkit
pnpm check
```

规则和文档入口见 [CLAUDE.md](CLAUDE.md)，从写需求到合并的步骤见 [docs/development.md](docs/development.md)。

## 分支

| 分支      | 用途                 |
| --------- | -------------------- |
| `alpha`   | 开发集成（默认分支） |
| `beta`    | 打包试用             |
| `release` | 正式发布             |

## 许可证

[Apache License 2.0](LICENSE)
