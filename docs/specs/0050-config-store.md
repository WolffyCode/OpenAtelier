# 0050 配置存取：`general` 和 `keybindings` 两个文件

> **状态：** 已完成
> **分支：** `feat/config-store`

## 背景

设置页有了（[0048](0048-settings-shell.md)），但改了什么都存不下来：语言跟着浏览器走，快捷键的覆盖表（[0045](0045-shortcut-model.md)）一直是空的。`packages/config` 还是个空包。

这一份做配置的存取：host 上每类配置一个能手改的文件，host 读、校验、盯着它变、按项改写；客户端拿到值，跟着变。先只有两类：`general`（语言、打开时显示）、`keybindings`（改过的快捷键）。把它们接到界面上是下一份需求。

## 用户场景

1. 用户在别的编辑器里打开 `~/.openatelier/config/general.json`，加一行 `"language": "en"` 存盘：开着的客户端马上拿到新值，不用重启。
2. 用户给自己的 `keybindings.json` 写了注释。之后在设置里改了一条快捷键：文件里只有那一处变了，注释和排版都在。
3. 用户手改时少写了一个逗号：客户端照旧用改之前的值，并且说得出是哪个文件、第几行第几列。
4. 用户把一条快捷键写成了不存在的键：只有这一条当没写，别的照常生效。
5. 用户在新版本里改过配置，又打开了旧版本：旧版本认得的照用，但不往文件里写，免得把新版本的东西弄丢。

## 验收标准

### 文件

- [x] 配置在 `$OPENATELIER_HOME/config/<分类>.json`，允许注释和行尾逗号。没有文件、文件是空的：全部用默认值。第一次改的时候才建文件，权限 0600。
- [x] `general`：`language`（`zh-CN`、`en`；没写是跟系统）、`startup`（`last-canvas`、`first-canvas`；没写是 `last-canvas`）。
- [x] `keybindings`：`overrides.mac`、`overrides.other` 各一张覆盖表，键是快捷键的完整 id，值是换成的几个键，空数组是「不用」。`Mod` 也认。现在没有的 id 留着，不报错。
- [x] host 启动时生成 `$OPENATELIER_HOME/schemas/<分类>.schema.json`，新建的配置文件用 `$schema` 指着它，编辑器里有补全和校验。

### 读

- [x] 手改存盘后 1 秒内客户端拿到新值；直接改写、换成另一个文件（先写临时文件再改名）、删掉文件都算。
- [x] 解析不了：这一类保留上一次的值，给出行、列；改好了问题就没了。一启动就解析不了时用默认值。
- [x] 某一项不对：只有这一项当没写，给出它的行、列，别的照常。快捷键的一条里有一个键写错，这一条整个退回默认键。
- [x] 文件的 `version` 比程序认得的新：认得的项照用，标出「来自更新的版本」，不许写。
- [x] 文件读不了（没权限）：保留上一次的值，标出来。

### 写

- [x] 一次改几项，要么都写进去，要么都不写。只动文件里那几处，注释、排版、别的项原样留着。
- [x] 去掉一项就是从文件里删掉它，退回默认值。
- [x] 写之前重新读一遍文件，按最新的内容改：用户刚手改、host 还没读到的东西不会被盖掉。
- [x] 写进去的值不合规则回 `INVALID_INPUT`；文件现在解析不了、来自更新的版本回 `CONFLICT`，文件一个字都不动。
- [x] 配置文件是软链接时（用户把配置放在自己的仓库里），改的是它指着的那个文件，链接还在。
- [x] 几个客户端连着同一个 host：一个改了，别的都拿到。

### 客户端

- [x] `ctx.config` 在连上本机 host 之前就能读：上次拿到的值在本地留了一份，没有就是默认值；连上以后以 host 的为准。
- [x] 断线时照旧读得到最后的值，重连后补上这期间的变化；没连上时改配置回 `UNAVAILABLE`。
- [x] `pnpm check:merge` 通过。

## 已定的默认

按推荐定的，维护者有不同意见直接改：

- **写的时候不报「被别人改过」，直接按最新内容改那几项**：一次只改几项，别的项原样留着，所以手改和设置页改的不会互相盖掉；真的同时改了同一项，后改的算数。写到一半发现文件又变了就从头再来，连着几次都这样才回 `CONFLICT`。
- **问题只说在哪、是哪一类，不带校验库的原文**：原文是英文，给用户看的话由界面按语言写；原文进 host 的日志。
- **一项的粒度到数组为止**：快捷键的一条是一个数组，里面一个键写错，整条退回默认，不拼出「一半是用户的、一半没了」的结果。
- **先不做迁移**：两类都是第 1 版，没有旧版本要升。第一次改结构时一起做；「文件比程序新」现在就要认，不然旧版本会把新版本的文件写坏。
- **分类由程序自己列，插件还不能登记**：等第一个要存自己设置的组件来做时，再按插件规范加登记的位置。
- **软链接指着的文件被手改，host 不会马上知道**：盯的是配置目录，链接没变。下次启动、下次在设置里改的时候会读到；不会丢东西，因为写之前总是重新读一遍。
- **删一项只删它自己和它的逗号**：`jsonc-parser` 自带的删除会把它前面的注释一起删掉，所以自己写。
- **只有用户这一层**：本设备、目录、对话、单卡几层等有配置项要用时再加。

## 设计

动到的公开接口：`config`（从空包开始）、`protocol` 多一个服务 `config`、`sdk` 多 `ctx.config` 和两类配置的声明、`host-core` 内置的配置服务、`client-core` 的 `ConfigService`。

### 声明一类配置

```ts
export const generalConfig = defineConfig({
  category: 'general',
  version: 1,
  schema: z.object({
    language: z.enum(LOCALES).optional(),
    startup: z.enum(['last-canvas', 'first-canvas']).default('last-canvas'),
  }),
});
```

- `defineConfig` 在 `@openatelier/config`；定义时就查：分类名合不合规矩、空文件能不能得出一份完整的默认值、有没有占用 `$schema` 和 `version`。
- 两类的声明放在 `sdk`（`config-categories.ts`）：`keybindings` 要用 `sdk` 的快捷键规则判断键写得对不对，host 和客户端都从这里拿，只写一份。
- `@openatelier/config` 的主入口只有声明和按项校验，客户端也用；解析、改写带注释的文件在子路径 `@openatelier/config/file`，只有 host 用，页面不打包 JSONC 解析器。

### `ctx.config`

host 和客户端是同一个接口，实现不同：host 的读写文件，客户端的跟着本机 host。

```ts
interface ConfigStore {
  get(config): 值; // 随时能读，同步
  problems(config): readonly ConfigProblem[];
  watch(config, listener): () => void; // 值或问题变了
  update(config, changes): Promise<void>; // [{ op: 'set', path, value }, { op: 'remove', path }]
}
```

- 用声明本身当键，不用字符串：类型直接从声明来。
- `update` 一次收几项：设置里把一个键从一条快捷键「换过来」给另一条，要两条一起改。
- 客户端的 `update` 返回时，`get` 已经是新值：host 先推变化、再回结果，同一条连接上先后不变。

### 协议

```ts
config.update   { category, changes } → {}                     risk: 'privileged'
config.values   话题，{ category } → { values, problems }      开场和每次变化都是整份
```

`values` 是文件里写了的、合规则的那些项，不补默认值：默认值各端按自己的声明补。没有这个分类回 `NOT_FOUND`。

### host

`host-core/src/config/`，跟文件服务一样内置，不经插件。每类一条队，读和写按先后做。盯目录用文件服务现成的 `DirectoryWatches`；系统的监听是异步起来的，起来以后再对一次账。写是先写临时文件、再改名换上去。

### 客户端

`client-core/src/config/`：`ConfigService` 订本机 host（`ctx.hosts.local()`）的 `config.values`，换了 host 就换着订。本地那一份经平台接口 `ConfigCache` 存，浏览器端用 `localStorage`：启动时要同步读到。

### 考虑过但没选的

- **客户端带上「我看到的是哪一版」，不一致就回 `CONFLICT`**：用户点一下开关，因为别处刚改了不相干的一项就失败，还得再点一次。按项改已经不会盖掉别人的，没必要。
- **host 把补好默认值的整份发过去**：客户端就分不出「用户写了」和「默认值」，设置页的「恢复默认」没法做；以后在客户端叠本设备那一层时也要重来。
- **每类配置一个服务**：方法和话题都一样，只差分类名。

## 验收记录

| 验收标准                                                         | 怎么验的                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 文件：允许注释和行尾逗号，没有文件、空文件用默认值，第一次改才建 | `packages/config/src/config-file.test.ts`「注释、行尾逗号都行」「没有内容就是什么都没写」「还没有文件、文件是空的」；`packages/host-core/src/config/host-config.test.ts`「没有文件」「第一次改才建文件」；权限在 `config-files.test.ts`「换上新内容」 |
| `general`、`keybindings` 各放什么                                | `packages/sdk/src/config-categories.test.ts`                                                                                                                                                                                                          |
| 生成 schema 文件                                                 | `host-config.test.ts`「生成给编辑器用的 schema 文件」，`config-file.test.ts`「导出给编辑器用的 JSON Schema」                                                                                                                                          |
| 手改后 1 秒内拿到；改写、换文件、删掉都算                        | `host-config.test.ts`「手改存盘」「整个配置目录删了」；`apps/host/src/config-service.test.ts`「手改文件推给订阅方」在真实进程和进程内各跑一遍。真实进程上量了 20 次，从存盘到客户端收到：中位 31 毫秒，最长 49 毫秒（机器负载 17）                    |
| 解析不了、某一项不对、来自更新的版本、读不了                     | `host-config.test.ts`「解析不了」「一条快捷键写错」「读不了」「文件来自更新的版本」；行列在 `config-file.test.ts`；去掉哪一项在 `valid-items.test.ts`                                                                                                 |
| 只动那几处，注释、排版都在；几项一起写                           | `config-file.test.ts`「改几项」一组；另外用随机生成的带注释内容对拍两万组：改完读回来的值跟直接在对象上改的一样                                                                                                                                       |
| 去掉一项退回默认值                                               | `config-file.test.ts`「去掉…」一组，`config-service.test.ts`                                                                                                                                                                                          |
| 写之前重新读，手改的不被盖掉                                     | `host-config.test.ts`「用户刚手改、host 还没读到」「写到一半文件又变了」「一起发来的几次改动」                                                                                                                                                        |
| `INVALID_INPUT`、`CONFLICT` 时文件不动                           | `host-config.test.ts`「有一项不合规则」「文件解析不了」「文件来自更新的版本」                                                                                                                                                                         |
| 软链接                                                           | `config-files.test.ts`「是软链接」，`config-service.test.ts`「配置文件是软链接」                                                                                                                                                                      |
| 几个客户端都拿到                                                 | `config-service.test.ts`「手改文件推给订阅方；一个客户端改了，别的都拿到」                                                                                                                                                                            |
| 客户端：连上之前、连上以后、断开期间、换了地址                   | `packages/client-core/src/config/config-service.test.ts`；本地那一份在 `apps/web/src/storage/config-cache.test.ts`                                                                                                                                    |
| `pnpm check:merge`                                               | 在分支上跑过                                                                                                                                                                                                                                          |

另外故意改坏六处（没变也通知、不认更新的版本、出错后队列断掉、不比对就换文件、目录删了不重新盯、不留本地一份），对应的测试都失败。
