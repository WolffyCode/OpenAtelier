---
description: "隔离本机 Paseo 守护进程。"
kind: "package-reference"
---

# @openatelier/paseo-runtime

[English](README.md) | 中文

## 概述

桌面 Host 管理一个共享的守护进程，向提供方发放客户端租约。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

数据根和渠道取自 `OA_DATA_ROOT`、`OA_CHANNEL`，安装标识取自 `ctx.oaHostSource`，部署根目录按本包装在哪里推出；四样都能在配置里另给。`providers` 列出私有守护进程要启用的提供方，各自的设置原样写入，比如另一个端点的环境变量和它提供的模型。其余提供方都关着；换了设置重开会按「策略已变」拒绝。先登记运行时，再登记提供方。插件卸载时先冻结、停止运行时，再把停止结果交给它的活动登记，停净的确认让登记处知道运行时已销毁。订阅者离开时释放租约，连接失效时丢弃旧租约。

<a id="understand-the-implementation"></a>
## 理解实现

运行时检查目录归属、标记权限和服务端入口文件。子进程继承命令搜索路径、语言环境、临时目录、用户目录和代理设置。宿主凭据和预加载选项留在 Host。渠道根下的 `paseo/` 保存运行策略，`oa/contract/paseo-instance.json` 记录最近的守护进程身份和停服阶段，供重启后核对。

守护进程只加载一个插件，随包放在 `plugin/`，每次启动时拷进守护进程的目录，因为编译它的程序读不了应用的归档文件。Host 把另一个供应商的环境交给它，比如中转的地址和密钥。插件只存在内存里，这个供应商的 agent 启动时才加上，密钥不进任何文件。一个会话带的东西也一样：给 agent 命令的参数、MCP 服务器和全局说明。环境或这些东西没有交过的会话会启动失败，不会退回用户自己的账号，也不会缺着东西往下跑。参数经一层随即被命令替换掉的 shell 加上，因为守护进程会把自己的选项存盘。这个插件是必需的，缺了它守护进程不运行。

客户端走 Paseo 在锁文件里写明的私有通道：只有本用户能打开的套接字，放在用户的运行目录里，跟同一用户其他 Paseo 守护进程的放在一起，名字带所服务目录的哈希。运行时拒绝名字属于别的目录或对他人开放的通道，把它记进日志；崩溃后只清理这一个和自己目录里的那个。

<a id="model-experience"></a>
## 模型体验

无。运行时只管理本地进程，不发送提示词。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

检查不会改变提示词或缓存键。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 第一次获取租约时启动或重新连接私有实例。已知探测结束后保护 65 秒。重连后提供方须报告第一份稳定基线。没有可观察事件的后台刷新无法延长窗口。探测开始 65 秒后仍未结束时，向 Host 告警一次。停服待确认时禁止换包。
- 探测仍在保护期内时要求停机，会因刷新返回 pending。Host 可以先退出：独立进程 `scripts/stop-later.mjs` 等保护期过后停掉守护进程，期间被别的 Host 接管了就不动它。之后同一个运行时再停只会报 unconfirmed，因为回收只接管锁已不在的守护进程。必须马上停的调用方要先等保护期过去。
- 桌面包不带 Paseo 自带的插件，Paseo 也没有关掉它们的设置。守护进程每次启动会在日志里写 21 条 `Failed to start built-in plugin` 错误，然后照常运行。
- 受保护的探测不是用户的工作，所以检查报 idle，退出时不会提醒。保护期内要求更新仍会被拒绝，因为更新要先确认守护进程已停。

<a id="dev-note"></a>
### 开发备注

在 macOS 上运行 `pnpm exec vitest run packages/oa/paseo-runtime/tests`。
