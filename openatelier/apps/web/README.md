# 在 Mac 上启动 OpenAtelier Web

从仓库根目录使用 Node.js 24 和 pnpm 11.28.5。安装和构建共用 `packages/oa` 的独立工作区与锁文件。

```sh
pnpm -C packages/oa install --frozen-lockfile
pnpm -C packages/oa build
```

## 首次配置

将启动配置放在仓库、工作区和数据目录之外。首次使用时在终端执行以下命令。已有配置请直接编辑，避免覆盖。

```sh
private="$HOME/openatelier-private"
mkdir -m 700 "$private" &&
  mkdir -m 700 "$private/data" &&
  install -m 600 openatelier/apps/web/local.example.json "$private/local.json"
```

编辑 [配置模板](local.example.json) 的本机副本，替换所有示例值。文件必须是当前用户独占的普通文件，最大 64 KiB。路径使用展开后的绝对路径。不要在启动配置、命令或仓库中填写密钥、服务地址、环境变量或启动参数。

| 字段 | 设置 |
| --- | --- |
| `dataRoot` | 上面创建的私有 `data` 目录。应用在其下使用独立的 `home` 和 `paseo`。 |
| `workspacePath` | 允许对话操作的现有项目目录。与数据目录互不包含。 |
| `executablePath` | 用冒号分隔受信任的现有目录，包含所选系列的原生 `claude`、`codex` 命令和所需解释器。核对搜索顺序，避免包装器、工作区和他人可写目录。 |
| `providerSource` | 受信的本机 Paseo 配置 JSON 路径，由后端核心层读取。文件必须在工作区和数据目录之外，由当前用户拥有，组和其他用户不可写，单链接普通文件，非符号链接，最大 4 MiB。 |
| `providers` | 从来源的 `agents.providers` 选择一到两项。每项的 `id` 精确匹配来源键，`family` 等于其 `extends`，仅限 `claude` 和 `codex`，每个系列最多一项。`model` 填该项唯一标记为默认的模型 ID，保留方括号等后缀。 |

派生提供方必须启用，名称不重复，且在来源文件中已配好该系列的 HTTPS 服务地址和认证资料。Claude 系列使用 `ANTHROPIC_BASE_URL` 和 `ANTHROPIC_AUTH_TOKEN`，Codex 系列使用 `OPENAI_BASE_URL` 和 `OPENAI_API_KEY`。无需另行登录官方账号。后端核心层核对派生定义，paseo 服务分别向原生程序提供所需配置。请只使用可信的程序和服务，程序主动输出的内容可能进入对话或诊断记录。来源校验失败时不会改用内建提供方。

若只使用内建提供方，省略 `providerSource`，每一项的 `id` 与 `family` 相同，`model` 可用 `null`。内建和派生项不能混用。

## 启动和重新认证

在交互式终端启动已构建的入口，保留终端窗口。

```sh
node openatelier/apps/web/lib/start.js "$HOME/openatelier-private/local.json"
```

应用只监听本机回环地址的随机端口。启动器通过标准输入把网关签发的一次性入口交给 macOS 打开默认浏览器。终端显示的地址不含登录凭据，只能复用同一浏览器已有的会话。不要复制或转发启动链接。浏览器客户端清除登录片段后向同源网关交换 HttpOnly 会话，随后用不含票据的页面替换登录页。请使用受信任的默认浏览器，避免记录启动地址的扩展。一次性入口有效期为 60 秒，会话最长 12 小时。

出现 `Authentication required` 时，保留原页，在启动终端按一次回车。等待同一浏览器配置下的新页面完成认证，回原卡点“重新连接”。不要刷新原页，以免丢失未发送草稿。回车不会重启服务或提交消息。

点击“新建对话卡”，核对工作目录、提供方和模型。首次加载可能需要等待提供方就绪，可用“重新核对”刷新。第一条消息发出时才创建 Agent。浏览器返回、前进或刷新会核对原实例、工作区和 Agent。关闭卡片或网页只断开观察，停止当前轮请用卡内的停止按钮。按 Ctrl+C 退出应用并释放本次启动的服务。

浏览器地址保留对话定位信息，当前标签的历史状态可包含在途消息编号。清除浏览历史可删除定位信息。原生对话记录保存在私有数据目录，退出后仍保留。删除本地记录前，先停止应用并确认私有数据目录中所有内容均可丢弃，再由目录所有者移除。提供方来源文件由用户另行管理。发送后，原生程序可将输入、上下文和工具结果交给所选服务。清理本地数据不会撤回已经发出的内容。

启动失败时，`oa:error.invalid` 需要核对文件路径、JSON 和选择项，`oa:error.forbidden` 需要检查所有者、权限和目录隔离，`oa:error.conflict` 表示应先核实已有实例，`oa:error.unavailable` 可能表示系统无法打开浏览器。不要删除运行中实例的占用文件。
