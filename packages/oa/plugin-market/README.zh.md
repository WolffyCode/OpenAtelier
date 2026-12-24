---
description: "找、装、更新 OpenAtelier 的界面插件，并填好设置里它们的两页。"
kind: "package-reference"
---

# @openatelier/plugin-market

[English](README.md) | 中文

## 概述

这个私有插件让用户找、装、更新、停用和卸载界面插件。后台那一半读插件清单、核对安装包，经 DSH 的插件管理改动配置；浏览器那一半填设置里“界面插件”下面的两页。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

| 配置 | 意思 |
|---|---|
| `officialListUrl` | OpenAtelier 自己的清单。签名从同一个地址加 `.sig` 取 |
| `officialKeys` | 给清单签名的 Ed25519 公钥，每把 32 字节，写成 base64。一把都没有时，没有插件算官方的 |
| `checkIntervalMs`、`freshMs` | 隔多久查一次新版本；打开页面时，多旧的清单还能直接用 |
| `stallTimeoutMs` | 下载时多久没有动静就放弃 |

插件是一个带 bundle 补丁的 npm 包，`package.json` 里有 `openatelier` 字段：

| 字段 | 意思 |
|---|---|
| `api` | 能配合的插件接口范围；现在的版本是 `src/host/api-version.ts` 里的 `PLUGIN_API_VERSION` |
| `title`、`description`、`adds`、`keeps` | 给用户看的字：一段文字，或者每种语言一段，其中要有 `en` |
| `category` | `cards`、`chat`、`languages`、`files`、`themes` 之一 |
| `icon` | `glyph` 是图标表里的名字，或包里一个只用路径、画在 24 网格上的 SVG 文件；`color` 是色板里的名字 |
| `author`、`isDesktopOnly`、`needsApp` | 作者；是不是桌面版才能用；从哪一版软件起能用 |
| `settingsPage` | 它在设置里登记的那一页的编号 |

插件的后台部分把数据存在 `ctx.oaPluginMarket.dataFolder(id)` 给的文件夹里。更新时这个文件夹不动；只有用户说了要删，卸载时才跟着进废纸篓。

清单是一个 JSON 文件，有 `format`、`sequence`、`name`、`plugins`，每一项的写法见 `src/host/list-file.ts`。每出一份新的，`sequence` 就变大。

<a id="understand-the-implementation"></a>
## 理解实现

| 位置 | 做什么 |
|---|---|
| `src/host/lists.ts`、`list-feed.ts` | 下载、核对清单，每份清单在磁盘上留着最后一份好的 |
| `src/host/package-file.ts`、`manifest.ts` | 读安装包，不解到磁盘，也不跑里面的代码 |
| `src/host/installer.ts` | 改动配置，一次只改一样；新版装坏了就把原来那一版装回去 |
| `src/host/folder-watch.ts` | 开发中的插件，文件夹一有改动就重新启动它 |
| `src/host/jobs.ts` | 所有窗口看到的同一个队列 |
| `src/host/market.ts` | 把上面这些合成一份状态，每个窗口都跟着它 |
| `src/client/market-model.ts` | 一个窗口里这两页的状态 |
| `src/client/system-plugins.ts` | 软件自带的插件，逐个写明 |

装插件就是让它的代码跑起来，所以不凭安装包或清单自己说的话来信任它。只有两种算官方：写着它校验码的清单由受信任的公钥签过名，或者安装包本身签过名。下载来的包，大小、校验码、名字和版本都要跟清单里那一项一致。别处来的包用了官方插件的名字，不给装。安装脚本要先给用户看过才跑。

插件的后台部分起不来，就停用它并留着原因。浏览器部分失败时先重试一次，仍然不行就报给后台，同样停用。软件启动以后，插件接口版本不合的会被停用。

所有东西都存在 `$OA_DATA_ROOT/oa/ui-plugins` 下：记录、清单、在用的安装包、预览图和各插件自己的文件夹。

<a id="model-experience"></a>
## 模型体验

无。本包只安装界面插件，并画出它们的页面。

#### KV Cache 影响

提示词内容和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- OpenAtelier 的清单还没有发布，也还没有公钥，所以市场会说还没有清单，所有插件都算个人的。
- 插件接口版本不合的插件，是在软件启动以后才停用，不是在启动之前拦住。
- 要重启才生效的改动会写明，但页面上没有重启按钮。
- 插件停用或卸载后，它的卡片上显示的是种类编号，不是名字。
- 浏览器卡和对话组件是软件的一部分，不列为插件。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。测试里删掉的数据放在 `$OA_DATA_ROOT/oa/ui-plugins/trash`，不进用户的废纸篓。
