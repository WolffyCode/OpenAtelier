# 0064 对话契约：随消息发图片和文件

> **状态：** 已完成
> **分支：** `feat/contract-attachments`

## 背景

对话卡的输入框要能带图片和文件：用文件选择器在这个对话所在的电脑上选，或者粘贴图片。内部引擎的做法是：文件先交给它存一份（存到它自己的上传目录里），发消息时带上存下的那份；图片当图片交给模型，也记进对话历史；普通文件只把名字、路径、类型、大小写给模型，不记进历史。现在的契约里消息只能带 base64 的图片（`images`）和分叉带来的一段历史，没有交文件的方法。

这一份补后台这一半：契约、内部引擎的翻译、测试用的假后台、客户端的共享对话数据。界面（附件按钮、草稿上的附件条、消息上的图片）是对话界面那条线的事。

行为照内部引擎 0.19.1，它不给的数据不编。

## 用户场景

1. 在输入框点附件，用文件选择器在这个对话所在的电脑上选两个文件（一张截图、一份笔记）：草稿上多两个附件，截图当图片、笔记当文件。
2. 粘贴一张图片：草稿上多一个图片附件。
3. 不写字，只带着那张图发出去：照常发出，模型看得到这张图。
4. 发出去以后，对话里那条消息带着图片缩略图；刷新、换一台客户端看还在。随它发的笔记不在消息上（引擎不记）。草稿上的图片附件也看得到缩略图。
5. 选了一个 200MB 的视频：交不了，提示太大，草稿不变。
6. 回复还在跑，带着一张图排一条；后悔了把它从排队里撤回：文字和那张图都回到草稿。
7. 不想带了：把那个附件从草稿上去掉。

## 验收标准

### 交文件

- [x] `agents.uploadAttachment({ source })`：`source` 是 `{ kind: 'path', path }`（这台 host 上的文件）或 `{ kind: 'data', name, mimeType, data }`（base64）；交给内部引擎存一份，回 `{ attachment }`。
- [x] 附件 `{ kind: 'uploadedFile', role, id, name, mimeType, size, path }`：`path` 是引擎存下的那份；png、jpeg、gif、webp 的 `role` 是 `image`，别的是 `file`。按路径交的，类型按扩展名认，认不出的是 `application/octet-stream`。
- [x] 这台电脑上的超过 50MB、base64 的超过 32MB 回 `INVALID_INPUT`（`details.reason` 为 `tooLarge`），不是文件回 `INVALID_INPUT`（`notFile`），不在了回 `NOT_FOUND`；引擎没存下回 `CONFLICT`（`rejected`），引擎给的原因只进 host 的日志。

### 消息带附件

- [x] 附件联合多 `uploadedFile`；`UserMessageInput.images` 去掉，图片也是附件。`agents.create`、`agents.send`、`agents.switchProvider` 的消息都能带，照引擎的形状交给它（图片带 `role: image`）。
- [x] 排队项多 `attachments`：随它排着的文件（图片也是），撤回回的那一项带着它们；引擎排队项上别的附件种类（PR、issue、review、文字）不往外送。
- [x] 历史里 `message.user` 的 `data.images` 是随它发的图片（引擎记下的那份：`id`、`name`、`mimeType`、`size`、`path`），没有图片时不带；普通文件不在上面。

### 看图

- [x] `agents.readUpload({ path })`：读回引擎存下的一个文件，回 `{ data, mimeType }`（base64）。只认引擎的上传目录（真实路径在里面，跟引擎自己读上传图片一样），32MB 封顶，别处的回 `INVALID_INPUT`（`details.reason` 为 `notUpload`），不在了回 `NOT_FOUND`。

### 客户端的共享对话数据

- [x] `ctx.conversations.attach(key, sources)`：一个个交给这个对话所在的 host，都交好了按顺序加到草稿附件的最后；有一个失败整批不加、抛那个错误；交的时候草稿被放手了就不加。
- [x] `ConversationDraft.images` 去掉；草稿的附件发送时随消息交出去、没发成放回；有文字或有附件就能发。
- [x] 自己刚发的那条（还没等到回声）的 `data.images` 跟回声一样。

### 测试

- [x] 契约的单测；读文件、认类型、上限的单测；引擎翻译和会话的单测；共享对话数据的单测。
- [x] 测试用的假后台答 `uploadAttachment`。
- [x] 引擎契约测试（真引擎、脚本化的假模型）：交一张图和一个文件、带着发，模型收到图片和那个文件的路径，历史里那条消息记着图片、不记文件；只有图片没有文字也能发。
- [x] 主链路无头验收带上附件。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者睡了，今晚不问，按推荐定；有不同意见直接改：

- **选的时候就交给引擎存**（跟引擎的客户端一样），不等发送：发之前原文件改了、删了，发出去的还是选的时候那份。引擎存下的拷贝不删，引擎自己也不清。
- **图片也走附件，去掉 `images`**：引擎新版就是这样（图片带 `role: image` 上传），旧的直接带 base64 的写法是它的兼容路子。粘贴的图片走 `data`。
- **png、jpeg、gif、webp 当图片，别的当文件**：引擎能当图片交给模型的只有这四种位图；svg、heic 交过去只会变成一段路径文字，所以当文件。这条规矩写在契约里（`attachmentRoleOf`），引擎插件和假后台共用。
- **类型按扩展名认**：从这台电脑上选的文件没有系统选择器给的类型；常见的几种照标准写，别的当二进制。
- **这台电脑上的文件 50MB 封顶**：照引擎客户端；先看大小，太大的不读进内存。
- **经连接传 base64 的 32MB 封顶**（粘贴的、看图读回来的）：host 攒着没发出去的数据超过 64MB 就断开连接，base64 比原文多三分之一，50MB 的图读回来会把连接撑断。
- **选的时候交好、重试带同一份**：引擎按内容认重发（附件也算在里面），每次上传都换新的 id 和路径；发送时才上传的话，网络重试会被引擎当成另一条。
- **有文字或有附件就能发**：照引擎的输入框。0059 原来定的「光有附件不发」偏离了引擎，这次改正，0059 的文档一起改了。
- **交文件的风险等级是 `privileged`**：读这台电脑上的任意文件、交给模型，引擎也把上传算作写工作区。
- **一次交一个**：跟引擎的客户端一样，大文件不同时占着连接。
- **看图走一个只读引擎上传目录的方法**：客户端拿不到 host 上的文件内容，对话界面那条线要在草稿上、消息上显示缩略图。引擎自己是给下载令牌走 HTTP；我们的连接只有方法调用，就回 base64，界面按路径缓存。不给缩略尺寸，真遇到大图卡再加。
- **看图的风险等级是 `read`**：只读引擎自己存下的文件，读不到别处。
- **假后台不读文件**：按路径交来的都当二进制文件；要在界面测试里测图片用 `data`。

## 设计

### 契约

```ts
const storedFileSchema = z.object({ id, name, mimeType, size, path });
const uploadedFileAttachmentSchema = storedFileSchema.extend({
  kind: z.literal('uploadedFile'),
  role: z.enum(['image', 'file']),
});
const messageAttachmentSchema = z.discriminatedUnion('kind', [chatHistory, uploadedFile]);
// userMessageInputSchema 去掉 images
// message.user 的 data 多 images: storedFileSchema[]（可选）

uploadAttachment: defineRpc({
  input: { source: { kind: 'path', path } | { kind: 'data', name, mimeType, data } },
  output: { attachment: uploadedFileAttachmentSchema },
  risk: 'privileged',
}),
readUpload: defineRpc({
  input: { path },
  output: { data, mimeType },
  risk: 'read',
}),
```

### 引擎插件

- `attachment-files.ts` 读出要交的内容、名字和类型，查 50MB 的上限；读回引擎存下的文件时先查真实路径在引擎的上传目录（`<引擎数据目录>/uploads`）里。
- 引擎客户端的 `uploadFile`（`file.upload.request` 加文件帧）存一份；回的 `uploaded_file` 翻成附件。
- 发消息时附件翻回引擎的 `uploaded_file`，图片带 `role: image`。
- 引擎的用户消息条目上的 `images`（文件名叫 `fileName`）翻成 `data.images`（叫 `name`）。

### 客户端

`SharedConversations.attach` 交文件、加进草稿；`ConversationDraft` 去掉 `images`；发送规则改成有文字或有附件。

### 怎么验证

见验收标准「测试」。

## 验收记录

先照引擎 0.19.1 的源码核过：客户端交文件走 `uploadFile`（`file.upload.request` 加文件帧），引擎存到 `<数据目录>/uploads/<id>/<文件名>`；发消息时 `role: image` 的 `uploaded_file` 被读成图片交给模型、记进用户消息的 `images`，别的文件只写成一段「Uploaded file / Path / MIME / Size」的文字，用户消息上不记；引擎的输入框有文字或有任一附件就能发。

| 验收标准             | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 交文件               | `plugins/engine/src/host/agents/attachment-files.test.ts`（按路径读、扩展名认类型、base64、不在、不是文件、不是绝对路径、这台电脑上的超过 50MB 不读内容、base64 的超过 32MB）；`engine-session.test.ts`「附件」：按路径交、粘贴的 base64、引擎没存下回 `CONFLICT`（`rejected`）原因只进日志；`packages/protocol/src/agents.test.ts`（形状、风险等级、png/jpeg/gif/webp 当图片）；引擎契约测试「附件」两条：真引擎存下的是一份拷贝                                                                                            |
| 消息带附件           | `plugins/engine/src/host/translate/attachments.test.ts`（交给引擎是 `uploaded_file`，图片带 `role: image`；引擎存下的翻成附件）；`records.test.ts`（用户消息带引擎记下的图片，没有图片不带）；引擎契约测试：带着一张图和一个文件发，模型的请求里有图片块和那个文件的路径，历史里那条消息记着图片、不记文件；只有图片没有文字也能发；`records.test.ts`「排队项带的文件照引擎往外送」：图片带 `role: image` 的当图片，PR、文字这些不送；引擎契约测试「排队的撤回和提前」：带着一张图排队，排队里那一项和撤回回的那一项都带着它 |
| 看图                 | `attachment-files.test.ts`「看引擎存下的文件」：上传目录里的回 base64 和类型，目录外的、经链接跳出去的回 `notUpload`，不在了回 `NOT_FOUND`、超过 32MB 不读回来；`engine-session.test.ts`「看图」；引擎契约测试里读回来的就是交的那张图                                                                                                                                                                                                                                                                                       |
| 客户端的共享对话数据 | `packages/client-core/src/conversations/conversations-service.test.ts`「附件」4 条：一个个交、都好了按顺序加进草稿；有一个失败整批不加；交的时候草稿被放手了不加；只有附件也能发、自己刚发的那条带着图片（文件不带）；「断线时发不出去」：附件放回草稿                                                                                                                                                                                                                                                                       |
| 假后台               | `packages/testkit/src/node/fake-agents-host.test.ts`「假 host：附件」：粘贴的图片当图片、按路径交的当文件，只有附件也能发，看图读回交的那份、没交过的回 `NOT_FOUND`                                                                                                                                                                                                                                                                                                                                                          |
| 主链路无头验收       | `tests/chain/conversation-chain.test.ts`「A 拿这台 host 上的一张图做附件发一条：两边那条消息都带着图片，模型收到图片」                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm check:merge`   | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
