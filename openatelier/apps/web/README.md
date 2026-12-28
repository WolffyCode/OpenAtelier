# 在 Mac 上启动 OpenAtelier Web

从仓库根目录使用 Node.js 24 和 pnpm 11.28.5。安装和构建共用 `packages/oa` 的独立工作区与锁文件。

```sh
pnpm -C packages/oa install --frozen-lockfile
pnpm -C packages/oa build
```

## 准备本机配置

在仓库和工作目录之外新建私有目录。下面的命令只用于首次配置。

```sh
private="$HOME/openatelier-private"
mkdir -m 700 "$private"
mkdir -m 700 "$private/data" "$private/data/home"
install -m 600 openatelier/apps/web/local.example.json "$private/local.json"
```

编辑 [配置模板](local.example.json) 的本机副本。路径必须展开成绝对路径。不要把本机配置、令牌或账号资料放进仓库。

| 字段 | 设置 |
| --- | --- |
| `dataRoot` | 指向上面创建的私有 `data` 目录，由当前用户独占。使用独立目录，避免与其他实例共享数据。 |
| `workspacePath` | 指向允许本次对话操作的现有项目目录。与数据目录互不包含。 |
| `executablePath` | 用冒号分隔受信任的现有目录，包含所选官方程序及其依赖的解释器。避免加入工作目录和可被他人写入的目录。 |
| `providers` | 保留已准备好的 `claude` 或 `codex`，也可同时启用两者。每项只出现一次。模型用 `null` 选择原生默认值，或填入该提供方可选的公开模型名。 |

先在 `dataRoot/home` 作为 HOME 的独立环境中完成相应官方提供方的认证。使用依赖系统钥匙串的程序时，独立 HOME 无法保证隔离系统账号，需要单独的系统用户来隔离。应用只向私有运行环境提供上述 HOME 和 PATH，不继承启动终端的 API 密钥。配置文件不接受密钥、命令、参数、权限覆盖或环境变量。目录检查和提供方探测不能证明账号已登录。

## 使用和退出

```sh
pnpm -C packages/oa --filter @openatelier/web start "$HOME/openatelier-private/local.json"
```

启动器在本机回环地址监听随机端口，通过 macOS 打开默认浏览器。一次性入口经标准输入交给系统，网页立即清除地址片段并交换 HttpOnly 会话。终端只显示无凭据的地址。不要分享启动链接。启动片段有效期为 60 秒，会话最长 12 小时。认证过期时，先退出应用再重新启动。

点击“新建对话卡”，核对工作目录、提供方和模型。首次加载可能需要等待提供方就绪。第一条消息发出时才创建 Agent。浏览器的返回、前进和刷新可重新核对同一实例、工作区和 Agent。关闭卡片或网页只断开观察，停止当前轮请用卡内的停止按钮。按 Ctrl+C 退出应用并释放本次启动的服务。

浏览器地址只保存定位信息，当前标签的历史状态可包含在途消息编号。删除浏览历史可以移除这些定位信息。原生对话记录和提供方资料保存在私有数据目录，退出应用后仍保留。需要删除本地记录时，先停止应用并确认该私有目录中的所有数据都可丢弃，再由目录所有者移除。清除浏览记录不会删除对话。发送后，所选提供方的客户端可将输入、上下文和工具结果交给相应服务。要避免提交消息，请勿发送。提供方对已接收内容的处理由其服务条款决定。

启动失败时，`oa:error.invalid` 需要核对文件路径、JSON 和目录，`oa:error.forbidden` 需要检查所有者、权限和目录隔离，`oa:error.conflict` 表示应先核实已有实例，`oa:error.unavailable` 可能表示系统无法打开浏览器。不要删除运行中实例的占用文件。
