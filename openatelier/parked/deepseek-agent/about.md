# 卸下来的内置 DeepSeek agent

底座进程里自带一个 agent，OpenAtelier 曾把它当成一个 CLI，叫 DeepSeek，跟 Claude、Codex 并排。2026-12-25 卸下，之后的开发不再考虑它。

这里的代码不编译、不检查、不打包。它的 agent 还在底座里，只是没有入口；底座里只改了输入框的“@”菜单，不再列它的会话。DeepSeek 当模型提供方，比如在 Claude 下面填它的地址，不在此列，照常能用。

## 放了什么

| 目录 | 原来在哪 | 做什么 |
|---|---|---|
| `agent-directory-builtin/` | `packages/oa/agent-directory-builtin/` | 把底座自带的 agent 接进 agent 目录：对话、模型、权限、用量 |
| `settings-models/` | `packages/oa/settings-models/` 的同名路径 | “模型与 CLI”页里它的提供方怎么读写、设置文件认得哪些项 |
| `chat-composer-model/` | `packages/oa/chat-composer-model/` 的同名路径 | 输入框里它的模型、力度、权限和计划模式怎么读写 |
| `chat-agent-sessions/` | `packages/oa/chat-agent-sessions/` 的同名路径 | 输入框上方那排胶囊里它的目标、子 agent 和后台任务，连同用例 |
| `canvas/`、`shell/` | `packages/oa/` 的同名路径 | 窗口用例里替它答话的假模型，和换上假模型的配置 |
| `component-chat/`、`dsh-open-bridge/` | `packages/oa/` 的同名路径 | 只有它才有的画面的窗口用例：压缩那一行，定时任务和工作流 |
| `openatelier-tests/` | `openatelier/tests/0311/` | 在桌面宿主里验它的用例的起法 |
| `settings-roles/` | `packages/oa/settings-roles/` 的同名路径 | “agent 预设”页里它的工作方式 |

`chat-composer-model/` 和 `chat-agent-sessions/` 从提交 `e5c94a1bf8` 挪出来，`canvas/`、`shell/`、`component-chat/`、`dsh-open-bridge/` 从 `106339cd0b`，其余从 `06f53b5933`，内容没改。只为它写在公共代码里的分支没有单独留文件，在下面几笔提交的改动里。

## 装回来

1. 用 `git log --grep 1225-drop-deepseek` 找出卸它的几笔提交，从新到旧逐笔 `git revert`。文件会回到原处，公共代码里的分支、部署清单、用例也一起回来。
2. 有冲突时，以现在的公共接口为准，把它改到能编译。
3. 在 `apps/desktop-host/openatelier.patch.yml` 里确认三处：`oa-agent-directory` 的清单里有 `builtin:deepseek`，有 `oa-agent-directory-builtin` 这一行，`schedule`、`ui-schedule` 和 `session-reference` 没有关着。
4. 跑 `pnpm install`、`pnpm run gen-config-catalog`、`pnpm run gen-plugin-packages`，再构建。
