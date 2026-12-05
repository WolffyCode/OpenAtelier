# 0026 文件契约

> **状态：** 已完成
> **分支：** `feat/contract-files`

## 背景

文件选择器（对话树「添加目录」、新对话「选目录」、以后配置里选 skill 目录、选提示词文件……）要看 host 所在那台电脑上的文件，A 电脑上的窗口能选 B 电脑上的目录，所以不能用系统对话框，要走协议。内部引擎虽然有列目录、模糊搜索的接口，但一次给全部、不分页、不能取消，还都在不承诺稳定的完整客户端上，所以文件服务归 host-core，直接用 Node 的文件接口。

这一份只定契约：`fs` 服务的方法和话题，加上让读能真的停下的 `cancel` 帧（协议、host-core、客户端连接一路接通）。文件服务的实现是另一份需求（`feat/host-files`），选择器是再后面一份。

## 用户场景

1. 文件服务的实现照这份契约在 host-core 里写 `fs`，读目录时照着调用上下文里的取消信号停下。
2. 选择器换目录时取消上一次还没完成的列目录：客户端马上不再等，host 那边也停下。
3. 同一套形状在 macOS 和 Windows 上都成立：路径的拆分、上一级、盘符和卷都由 host 算好，界面从不自己拆分隔符。

## 验收标准

- [x] `@openatelier/protocol` 导出 `fsContract`：方法 `list`、`stat`、`places`、`suggest`、`mkdir`，话题 `watchDir`；`list`、`stat`、`places`、`suggest`、`watchDir` 是 `read`，`mkdir` 是 `privileged`。每个都有合法、非法样例；`segments`、`parent`、`places` 的形状对 macOS、Windows 两组样例都成立。
- [x] 协议加 `cancel` 帧（`{ t: 'cancel', id }`）和错误码 `CANCELED`。
- [x] sdk 的调用上下文带取消信号；host 收到 `cancel` 帧、或者连接断了，就取消那次还没回复的调用；实现照着停下的回 `CANCELED`，已经做完的照常回结果，每个请求只回一个 `res`；已经回过的、不认识的 id 不理。
- [x] 客户端调方法能带取消信号：取消时马上回 `CANCELED`，排着没发的直接撤掉，发出去的再发 `cancel` 帧，之后来的回复不理。

## 设计

### `fs` 服务

| 方法 / 话题                   | 入参                                                     | 出参                                                           | 风险         |
| ----------------------------- | -------------------------------------------------------- | -------------------------------------------------------------- | ------------ |
| `list`                        | `{ path, cursor?, limit?, sort?, showHidden?, filter? }` | `FsPage`                                                       | `read`       |
| `stat`                        | `{ path }`                                               | `FsEntry`，符号链接再带 `target`                               | `read`       |
| `places`                      | `{}`                                                     | `{ favorites: Place[]; locations: Place[] }`                   | `read`       |
| `suggest`                     | `{ input, kinds?, limit? }`                              | `{ items: { path; label; kind; hits }[] }`                     | `read`       |
| `mkdir`                       | `{ parent, name }`                                       | `FsEntry`                                                      | `privileged` |
| `watchDir`（话题，host 编号） | `{ path }`                                               | 开场 `{}`；推送 `upsert { entry }`、`remove { path }`、`reset` | `read`       |

形状写在 `packages/protocol/src/fs.ts`，每个类型的字段说明在那里的注释里，这里只写定下来的规则：

- **路径由 host 算好**：`FsPage` 带 `segments`（从根到这一级，面包屑用）和 `parent`（已经是根时为 `null`），常用位置由 `places` 给；界面从不自己拆分隔符，所以同一份界面在 Windows 上也能用。
- **分页**：游标不透明；不给 `limit` 时一页 200 项（第一页小，能先画出来），最多 1000（后面的页用大页把整个目录拉完，客户端自己筛和排）。`total` 没读完时为 `null`。
- **排序**：不给时按名字升序；不管按什么排，文件夹总在前面；名字比较先做 NFC，再按自然顺序（`file2` 在 `file10` 前面，跟访达一样）。
- **项**：符号链接带 `linkTarget`，悬空的、成环的照样列出；没权限的项 `readable: false`，不让整页失败；`size`、`mtime` 只在当前页补；`package` 是 macOS 的 `.app` 这类包，当文件显示。
- **建议**：像路径的输入（以 `/`、`~` 或盘符开头）在它的上一级里按最后一段前缀补全，不像路径的按名字模糊匹配，照内部引擎的目录建议；`hits` 是 `label` 里命中的字符位置（UTF-16 下标），界面拿来高亮。默认只要目录、最多 20 条，上限 100 条（引擎的上限）。
- **推送**：只管目录的直接子项；`reset` 表示变化太多、或者目录本身被删、改名了，客户端重新 `list`。客户端先订再 `list`，中间的变化不会漏。
- **错误**：路径不存在或者不是目录回 `NOT_FOUND`（跟 `workspaces.open` 一致）；目录本身没权限读回 `PERMISSION_DENIED`；读受系统隐私保护的目录挂住时 5 秒回 `TIMEOUT`；`mkdir` 同名已存在回 `CONFLICT`，名字是空、`.`、`..` 或带路径分隔符回 `INVALID_INPUT`。

### 取消

- **帧**：`{ t: 'cancel', id }`，`id` 是要取消的那个 `req` 的。每个 `req` 照样只回一个 `res`：实现照着停下的回 `CANCELED`，已经做完或者停不下的照常回结果；`id` 不认识的不理、不回帧。
- **sdk**：调用上下文 `CallContext` 加 `signal`，类型是 sdk 已有的 `CancelSignal`（`isCancelled`、`onCancel`），不用平台的 `AbortSignal`：sdk 要能在没有 DOM、没有 Node 的环境里跑。建这种信号的 `createCancellation()` 原来是 `client-core` 模型实例里的私有类，挪进 sdk 成为唯一的一份，模型实例、host、客户端连接都用它。
- **host-core**：每条连接记着还没回复的请求；收到 `cancel` 帧取消对应的那个，连接断了全部取消。实现在取消之后抛了任何异常都回 `CANCELED`，异常不进日志。
- **客户端**：调用代理的 `call` 多一个可选的 `{ signal }`。取消时马上回 `CANCELED`：排着等连上的直接撤掉；发出去的再发一个 `cancel` 帧，之后来的回复不理。给写操作带信号没有意义（取消了也照常做完，只是结果不再送回来），文档里写明只给读带。

### 已定的默认

- **错误码叫 `CANCELED`**：一个 L，跟条目里工具状态的 `canceled` 一致。
- **取消后仍回 `res`**：没选「取消后不回」，这样「每个请求只回一个 `res`」在任何情况下都成立，host 和测试都简单；客户端那边早已不等它，回来了也不理。
- **`list` 的页长上限 1000**：设计里通用的「每页最多 200」是给对话列表这类同步集合的；文件选择器要在客户端按键筛整个目录，后面的页用大页拉得快。
- **`watchDir` 的开场是空对象**：目录内容一律经 `list` 拿，推送只管变化，免得开场和 `list` 两份数据对不上。

### 没选的做法

- **用 `AbortSignal`**：sdk、协议、客户端连接都按「没有 DOM、没有 Node」检查类型，`AbortSignal` 不在里面；sdk 本来就有 `CancelSignal`，一个概念只留一份。
- **`fs` 经内部引擎**：引擎的文件接口一次给全部、不分页、不能取消，把指向目录的符号链接报成文件，悬空的直接不见，而且都在不承诺稳定的接口上。

## 验收记录

| 验收标准                                        | 怎么验的                                                                                                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fsContract` 的方法、话题和风险，两个系统的样例 | `packages/protocol/src/fs.test.ts`：「fs 的形状在 macOS / Windows 上成立」两组（面包屑、上一级、根目录、常用位置、项）；`fs.list` 的入参和每种项的合法、非法样例；建议、看一项、建文件夹、目录推送；风险                                               |
| `cancel` 帧和 `CANCELED`                        | `packages/protocol/src/frames.test.ts` 的 `cancel` 合法、非法样例                                                                                                                                                                                      |
| host 取消还没回复的调用                         | `apps/host/src/protocol.test.ts`（真实进程、进程内两种 host 各跑一遍）：「cancel：还没做完的照着停下回 CANCELED，只回一个 res；已经回过的、不认识的 id 不理，连接照常」「断线时取消这条连接上还没回复的请求」；`packages/sdk/src/cancellation.test.ts` |
| 客户端调方法带取消信号                          | `packages/client-core/src/hosts/pending-requests.test.ts`：发出去以后取消、排着的时候取消、已经取消了的信号、有了结果以后再取消                                                                                                                        |
