# 0066 模型提供方：存下来、交给引擎

> **状态：** 已完成
> **分支：** `feat/model-providers`

## 背景

对话里能选的模型提供方现在只有 CLI 自带的「官方」那一条（用 CLI 自己的登录）。维护者要用别的模型服务（走某个 CLI，换掉它的地址和密钥）验证对话，内部引擎本来就支持这种「扩展某个 CLI 的自定义提供方」，但我们每次启动都重写引擎的配置、只放内置的，所以加不进去。

这一份做最小的后台：模型提供方存在用户的配置里，密钥单独存，引擎启动时翻成它的自定义提供方；对话契约的提供方列表带上「属于哪个 CLI」，选模型弹层能把它排在那个 CLI 的「官方」下面。界面上添加、编辑模型提供方不在这一份（三层配置的界面还没定）。

## 用户场景

1. 在配置文件里写一个扩展 claude 的模型提供方（名字、地址、模型和强度），密钥写进单独的文件；重启客户端以后，选模型弹层里 claude 下面多一条它，选它发消息能收到回复。
2. 同样配一个扩展 codex 的。
3. 密钥写错：只有这个提供方的对话出错（回合报模型服务回的错），别的提供方不受影响。
4. 配置里写错了一项（比如属于一个没开的 CLI）：跳过这一项、原因写进 host 的日志，别的照常。
5. 把一项的 `enabled` 改成 `false`：重启以后列表里没有它。

## 验收标准

### 存在哪

- [x] 模型提供方存在 `$OPENATELIER_HOME/config/models.json`（配置分类 `models`，走现有的配置服务，手改了照常读到）。每一项：属于哪个 CLI（`cli`）、名字、说明、启用没有、不是密钥的环境变量、模型和每个模型的强度。
- [x] 密钥存在 `$OPENATELIER_HOME/secrets/model-providers.json`，只有 host 读，不经配置服务、不推给客户端。host 只读不建：由写的一方建，目录 0700、文件 0600。读不懂时当没有密钥，原因进日志，原因里不带文件内容。
- [x] 提供方的 id 跟引擎的规矩一致：小写字母、数字、短横线，字母开头；不能跟内置的 CLI 重名。

### 交给引擎

- [x] 引擎启动时把每一项翻成引擎的自定义提供方：扩展它的 CLI，环境变量是配置里的加上密钥文件里的（同名时密钥文件里的为准），模型和强度原样。
- [x] 属于没开的 CLI、id 不合规矩、跟内置的重名的项跳过，原因进 host 的日志；不让引擎拒绝启动。
- [x] 关掉的（`enabled: false`）不交给引擎，也不算跳过。
- [x] 改了要重启客户端才生效。

### 对话契约

- [x] `agents.listProviders` 的每一项多 `cli`（属于哪个 CLI；内置的就是自己）、`source`（`official` 用 CLI 自己的登录，`custom` 自己配的）、`description`（没有是 `null`）。
- [x] 建对话、发消息、换提供方的 `provider` 填自定义提供方的 id，照常能用。

### 测试

- [x] 配置分类、翻译、契约的单测。
- [x] 引擎契约测试（真 host、真引擎、脚本化的假模型）：配一个扩展 claude、一个扩展 codex 的自定义提供方；列表里有它们，`cli`、名字、说明、模型和强度对；用扩展 claude 的那个建对话，CLI 按密钥文件里给的地址连到另一个假模型，回复回到对话里。扩展 codex 的只测列表：测试环境里 codex 自己的配置固定连假模型，看不出环境变量换没换地址；它连真服务由维护者手验。假模型不记请求头（里面有密钥），所以「密钥文件交到 CLI」用密钥文件里的地址来验。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者在等着验，按推荐定：

- **这一版改了要重启**：引擎支持不重启重载配置，但维护者这次只需要配一次；不重启就生效放到下一份。
- **地址不单独给**：各家 CLI 的环境变量名不一样，host 不猜哪个是地址；列表里给 `description`，弹层的第二行显示它。
- **哪个环境变量算密钥，由写的一方定**：host 只管把配置里的和密钥文件里的合起来交给引擎，不按名字猜。
- **密钥文件不放在 `config/` 下**：用户可能把配置目录放进自己的仓库同步，密钥不该跟着进去。
- **第一版只认 claude、codex 两家的扩展**：跟引擎插件开着的 CLI 一致。

## 设计

### 存法

```jsonc
// $OPENATELIER_HOME/config/models.json
{
  "version": 1,
  "providers": {
    "<id>": {
      "cli": "claude",
      "label": "名字",
      "description": "说明",
      "enabled": true,
      "env": { "不是密钥的变量": "值" },
      "models": [
        { "id": "模型", "label": "名字", "isDefault": true,
          "thinkingOptions": [{ "id": "high", "label": "High", "isDefault": true }] }
      ]
    }
  }
}

// $OPENATELIER_HOME/secrets/model-providers.json（0600）
{ "providers": { "<id>": { "env": { "密钥变量": "值" } } } }
```

`models` 和 `thinkingOptions` 的形状照内部引擎的自定义提供方，翻译时原样交出去。

### 对话契约

```ts
// providerInfoSchema 多：
cli: z.string().min(1),
source: z.enum(['official', 'custom']),
description: z.string().nullable(),
```

内部引擎的提供方快照只说是内置还是自定义，不说自定义的扩展了哪个 CLI，所以 `cli` 由 host 按配置补上。

### 怎么验证

见验收标准「测试」。

## 验收记录

| 验收标准           | 怎么验的                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 存在哪             | `packages/sdk/src/config-categories.test.ts`「models」：没写时为空、一项的默认值、id 不合规矩和缺项的逐项跳过；`plugins/engine/src/host/config/custom-providers.test.ts`「密钥文件」：没有文件、读得到、读不懂时原因里不带内容 |
| 交给引擎           | `custom-providers.test.ts`「翻成引擎的自定义提供方」：扩展 CLI、环境变量合并以密钥为准、没开的 CLI 和重名跳过、关掉的不交；`engine-config.test.ts`：自配的跟在内置的后面                                                       |
| 对话契约           | `packages/protocol/src/agents.test.ts`：三个新字段；`plugins/engine/src/host/translate/records.test.ts`：官方和自配的 `cli`、`source`、`description`                                                                           |
| 真引擎             | `plugins/engine/contract/custom-providers.test.ts`：经 host 正式入口列出两个自配的；用扩展 claude 的建对话，请求落到密钥文件里的地址、回复回到对话里；去掉引擎插件里的这一段时两条都挂                                         |
| `pnpm check:merge` | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                 |
