# OpenAtelier 插件作者指南

一个安装包可以贡献前端动作、组件、界面入口和后台能力。后端服务维护当前可用的业务接口清单。界面、其他插件和 `oa` 命令共享这份清单。动作选择和 API 调用各有自己的标识与授权，命令行只调用允许公开的 API。

## 先跑一个本地示例

先启动支持插件的 OpenAtelier。以下命令使用启动器目录中的 `./oa`；从源码运行时，在仓库根目录把 `./oa` 换成 `node openatelier/apps/cli/lib/main.js`。应用和命令默认共用 `~/.oa/alpha/`。如果启动应用时指定了 `OA_DATA_ROOT`，运行命令时也要使用同一绝对路径。CLI 不会替你启动应用。

在私有数据目录中新建 `plugins/demo/`，放入下面两个 UTF-8 文件。目录名、插件标识尾段和首个命令词均为 `demo`。目录需归当前用户所有，其他用户不能写。文件使用普通文件，不能用链接。

### manifest.json

```json
{
  "id": "oa:user.demo",
  "name": "演示",
  "version": "1.0.0",
  "permissions": ["oa:backend.run", "oa:user.demo.read"],
  "backend": "backend.mjs",
  "apis": [
    {
      "id": "oa:user.demo.echo",
      "type": "call",
      "summary": "返回整数",
      "permission": "oa:user.demo.read",
      "input": {
        "type": "object",
        "properties": { "x": { "type": "integer" } },
        "required": ["x"]
      },
      "output": { "type": "integer" },
      "command": ["demo", "echo"]
    }
  ],
  "contributes": []
}
```

### backend.mjs

```js
export default {
  'oa:user.demo.echo': ({ x }) => x,
}
```

这个示例只发布一个独立命令，保留原有的对话和界面入口。

### 查看、授权和运行

```sh
./oa plugins list --json
```

在返回的 `plugins` 中找到该插件。确认来源、代码、权限和 `state` 为 `available`，再把对应的 64 位 `digest` 填入下面的变量。授权绑定清单和前后台模块的精确内容，必须逐项同意整组权限或放弃安装。请勿提交密钥、会话令牌、日志或个人路径。

```sh
digest='填写刚核对的摘要'
./oa plugins install --id oa:user.demo --digest "$digest" --grants '["oa:backend.run","oa:user.demo.read"]'
./oa plugins enable --id oa:user.demo
./oa demo echo --help
./oa demo echo --x 41 --json
./oa demo echo --input '{"x":7}' --json
./oa plugins disable --id oa:user.demo
./oa --help
./oa plugins uninstall --id oa:user.demo
```

上面两次命令分别返回 JSON 整数 `41` 和 `7`。安装后默认停用。启用才注册接口和命令。停用会撤销登记和订阅，帮助中不再列出该命令。卸载会移除已批准副本，源目录由作者保留，因此仍可能显示为可安装。修改清单或模块后，应重新核对内容、卸载旧包并使用新摘要安装。

## 设计接口和扩展点

- 插件的可信身份来自安装来源。公共能力和官方插件一直开着，不能停用或卸载，用户插件可以替换官方插件的界面。插件包不能声明自己是公共或官方插件。
- 每个用户插件拥有 `oa:user.<slug>.` 前缀。插件声明格式见 `src/types.ts`，可开放位置见 `src/points.ts`。优先级是 -10000 到 10000 的整数。选择同一位置的实现时，优先用户指定的可用项，再按候选项优先级和稳定次序选择，默认官方实现兜底。
- 新动作由需求方在 `points` 中声明。例如 `{"id":"oa:user.demo.review","kind":"action","mode":"sequence","replaceable":true}`。提供方在 `requires` 中列出 `oa:user.demo`，在权限中列出这个点，再用自己命名空间的贡献标识注册。调用策略由声明方决定。`first` 选一个可用实现，`all` 收集并行结果，`sequence` 按次序等待结果。其他插件不能把封闭位置改为开放。
- 用户 API 的 `permission` 要归属自己的命名空间并在 `permissions` 中列出。调用其他用户插件还要声明依赖和目标权限。公开的应用状态需要 `oa:app.read`，读取对话目录、时间线和提供方需要 `oa:agents.read`；创建对话、发送、停止和答复批准需要 `oa:agents.write`。可申请的公共授权来自后端服务当前登记的能力。未知授权或接口会在安装页标出，不能安装。用户插件不能申请 `oa:app.manage` 或 `oa:plugins.manage`。
- 参数根为对象，声明 `properties` 和 `required`。支持字符串、布尔、整数、有限数字、对象、数组、空值、枚举和可空字段。参数及结果都会校验，未声明字段拒绝通过。命令路径写成词数组，首词用自己的 slug，不能与已有命令重名或互为前缀。
- 每个接口必须声明 `type`。一次调用用 `"call"`，只有这种接口能注册 CLI 命令。订阅用 `"subscribe"`，返回异步迭代器，`output` 校验每一项。网页插件还可以用 `context.api.connect(id, input)` 打开获授权的 `"duplex"` 公共能力，等 `opened` 完成后再 `send`。用户插件的后台进程只支持调用和订阅。

## 前端和后台的生命周期

前端代码可选。如需执行，在清单声明 `"frontend":"frontend.mjs"` 和权限 `oa:frontend.run`。这是**受信任的同页代码**，能接触页面内容。只批准你已经检查过的来源。前端模块导出同步的 `activate(context)`，在返回之前注册清单中已列出的动作、模型或视图。下例仅用于单独的测试数据目录。它会让“新会话”按钮调用演示接口并显示数字，不会新建对话。请先卸载示例包，把清单中的 `contributes` 改成下方内容，增加 `frontend` 属性和 `oa:frontend.run`、`oa:chat.new` 两项权限，再保存前端文件。

```json
[
  {
    "id": "oa:user.demo.action",
    "kind": "action",
    "point": "oa:chat.new",
    "label": "显示演示结果"
  }
]
```

### frontend.mjs

```js
export function activate(context) {
  context.action('oa:user.demo.action', async ({ api, notify, signal }) => {
    const value = await api.invoke('oa:user.demo.echo', { x: 41 })
    if (!signal.aborted) notify(String(value))
  })
}
```

在隔离目录重新核对摘要和权限，再执行以下命令。清空偏好只会撤销指定，仍会按优先级选择。停用演示插件后，官方“新会话”恢复。

```sh
./oa plugins list --json
digest='填写修改后的摘要'
./oa plugins install --id oa:user.demo --digest "$digest" --grants '["oa:backend.run","oa:user.demo.read","oa:frontend.run","oa:chat.new"]'
./oa plugins enable --id oa:user.demo
./oa plugins priority --id oa:user.demo --priority 3
./oa plugins prefer --slot oa:chat.new --id oa:user.demo
./oa plugins prefer --slot oa:chat.new --id null
./oa plugins disable --id oa:user.demo
./oa plugins uninstall --id oa:user.demo
```

视图用 `context.view(id, mount)` 注册。`mount` 接收 `root`、`signal`、`api` 和宿主提供的其他上下文，只在指定根中绘制，返回清理函数。通过 `context.onDispose` 交还注册期间占用的资源。订阅结束时应主动调用 `release()`。不要在组件里再启动后台进程或保存第二份会话记录。

后台模块在独立进程中运行，默认导出对象的键必须与所有声明的 API 标识一致。处理函数接收 `(input, ctx)`。通过 `ctx.invoke`、`ctx.subscribe` 访问获授权的能力，等待可用 `ctx.delay(ms)`，长任务检查 `ctx.signal.aborted`。可选导出 `dispose()`。不要依赖外部模块、环境变量或运行时文件系统。进程隔离不能代替代码审查。

目录里的直通能力有 `method`，没有 `input` 和 `output`。参数是对应方法的位置参数数组，例如 `ctx.invoke('oa:chat.send', [agentId, text, { messageId }])`。不传参数等于 `[]`。末尾的 `undefined` 会去掉，中间不能空着，`null` 表示明确清空。选项顶层不能带 `requestId`、`subscribe`、`signal`、`onEvent`。历史返回 `entries` 和 `pageInfo`，每一项的对话在 `entry.agent`。用户插件自己的接口仍要声明对象参数和结果格式。

## 调试

先用 `./oa status --json` 确认连接，再查 `./oa agents history --json`、`./oa plugins list --json`、`./oa --help --json`。CLI 在每次执行前取最新目录。无命令时先检查插件状态、依赖和授权。直通命令暂不接收参数，帮助里显示对应的 Paseo 方法名。其他命令的参数可逐项传入，数组和对象传 JSON，也可用 `--input` 一次传完整参数。成功结果写标准输出，失败写标准错误。

退出码 1 表示服务不可用或其他错误，2 表示参数或声明错误，3 表示身份或权限不符，4 表示未找到，5 表示冲突，6 表示写入回执未确认。遇到 6，先核对已有状态，避免重复执行。维护者可在 `packages/oa` 运行 `pnpm check`，工程演练脚本 `openatelier/scripts/v3/plugins.mjs` 使用临时私有目录和两个测试插件，不要求模型账号。
