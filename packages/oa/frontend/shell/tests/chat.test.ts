import assert from 'node:assert/strict'
import { test } from 'node:test'
import { draftFields, methods, PluginFeed, type Backend, type PreferencesFeed } from '@openatelier/contracts-backend'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { chatCommands, type ChatServices } from '../src/chat.ts'

function setup() {
  const calls: unknown[] = []
  const file = { type: 'uploaded_file' as const, path: '/uploads/image', fileName: '一.png', id: 'image', size: 1, mimeType: 'image/png' }
  const item = { type: 'assistant_message', text: '![图](子目录/a%20b.png)' }
  const page = { epoch: 'a/b', agentId: 'agent', entries: [{ seqStart: 7, item }] }
  const backend = {
    [methods.get]: async () => ({ agent: { id: 'agent', cwd: '/project' } }),
    [methods.fetch]: async (...args: unknown[]) => { calls.push(args); return page },
    [methods.suggestDirectories]: async (args: unknown) => { calls.push(args); return { entries: [] } },
  } as unknown as Backend
  const connection = { backend, files: {
    async read(cwd: string, path: string) {
      calls.push([cwd, path])
      return { bytes: new Uint8Array([2]), size: 1, mime: 'image/png', path, modifiedAt: 'time', kind: 'image' as const }
    },
    async readDraft(tabId: string, attachmentId: string) {
      calls.push(['draft', tabId, attachmentId])
      return { bytes: new Uint8Array([3]), size: 1, mime: 'image/png', path: '', modifiedAt: 'time', kind: 'image' as const }
    },
    async upload(input: File) { calls.push(input); return { requestId: 'upload', file, error: null } },
  } }
  const tab: TabRecord = { id: 'tab', kind: 'oa:chat', target: { agentId: 'agent' }, hostId: 'host' }
  const life = new AbortController()
  const feed = new PluginFeed<PreferencesFeed>(() => calls.push('closed'))
  const storage = { save: async () => {} }
  const services: ChatServices = {
    save: () => storage.save(),
    current: () => connection, readPreferences: () => feed, async editPreferences(edit) { calls.push(edit) },
  }
  const host = new EventTarget() as HTMLElement
  const chat = chatCommands(services, () => tab, host, life.signal, new Map())
  return { calls, page, item, file, tab, life, feed, chat, storage }
}

test('读图按主机和会话核原始行，Markdown 解析后才解码，路径不能由插件另填', async () => {
  const { chat, item, calls, page, file } = setup()
  const ref = { row: 'a/b/7', src: '子目录/a%20b.png' }
  const image = await chat.readImage(ref)
  assert.deepEqual(image.bytes, new Uint8Array([2]))
  assert.deepEqual(calls, [['agent', { projection: 'projected', direction: 'before', cursor: { epoch: 'a/b', seq: 8 }, limit: 1 }],
    ['agent', '子目录/a b.png']])
  item.text = '![图](file:///tmp/%E4%B8%AD.png)'
  await chat.readImage({ ...ref, src: 'file:///tmp/%E4%B8%AD.png' })
  assert.deepEqual(calls.at(-1), ['agent', '/tmp/中.png'])
  Object.assign(item, { type: 'user_message', images: [file] })
  await chat.readImage({ row: ref.row, attachmentId: file.id })
  assert.deepEqual(calls.at(-1), ['agent', file.path])
  Object.assign(item, { type: 'assistant_message', text: '![图](子目录/a%20b.png)' })
  for (const change of [{ epoch: 'other' }, { epoch: 'a/b', agentId: 'other' }, { agentId: 'agent', entries: [{ seqStart: 6, item }] }]) {
    Object.assign(page, change)
    await assert.rejects(chat.readImage(ref), { code: 'oa:error.forbidden' })
  }
})

test('跨消息、代码块、假路径、网络协议和缺少行号均进不了读文件接口', async () => {
  const { chat, item, calls } = setup()
  const row = 'a/b/7'
  const bad = { code: 'oa:error.forbidden' }
  await assert.rejects(chat.readImage({ row, src: '/private' }), bad)
  for (const src of ['https://host/img', 'data:image/png,1', 'ftp://host/img', 'file://other/x', '//other/p', 'http%3A%2F%2Fhost']) {
    item.text = '![图](' + src + ')'
    await assert.rejects(chat.readImage({ row, src }), bad)
  }
  item.text = '`![图](/private)`'
  await assert.rejects(chat.readImage({ row, src: '/private' }), bad)
  await assert.rejects(chat.readImage({ src: '/private' } as never), bad)
  await assert.rejects(chat.readImage({ row, src: '/private', path: '/private' } as never), bad)
  assert.equal(calls.some(args => Array.isArray(args) && typeof args[1] === 'string'), false)
})

test('伪造文件、跨页签偏好与旧命令一律被拒，撤销连同偏好订阅一起释放', async () => {
  const { chat, calls, life } = setup()
  await assert.rejects(chat.uploadFile(new File(['x'], 'f')), { code: 'oa:error.forbidden' })
  await assert.rejects(chat.editPreferences({ directory: '/', tabId: 'other' } as never))
  await assert.rejects(chat.suggestDirectories({ query: '', cwd: '/tmp' } as never))
  assert.deepEqual(calls, [])
  const feed = chat.readPreferences()
  await chat.suggestDirectories({ query: 'test', limit: 5 })
  await chat.editPreferences({ directory: '/work' })
  life.abort()
  assert.equal((await feed[Symbol.asyncIterator]().next()).done, true)
  await assert.rejects(chat.editPreferences({ directory: '/work' }))
  await assert.rejects(chat.suggestDirectories({ query: 'test' }))
  assert.deepEqual(calls, [{ query: 'test', limit: 5, includeFiles: false, includeDirectories: true }, { directory: '/work' }, 'closed'])
})

test('重开后草稿和没送出的消息里的图按页签和编号去读，从不交出路径，别的编号不读', async () => {
  const { chat, tab, calls } = setup()
  const image = (id: string) => ({ type: 'uploaded_file', id, path: '/uploads/' + id, role: 'image', mimeType: 'image/png', size: 1, fileName: 'a.png' })
  tab.state = { ...draftFields({ id: 'now', text: '' }, [image('typed')]), 'message:m': { text: '', attachments: [image('unsent')], step: 'unsent' } }
  for (const target of [undefined, { agentId: 'agent' }]) {
    tab.target = target
    for (const id of ['typed', 'unsent']) {
      assert.deepEqual((await chat.readImage({ attachmentId: id })).bytes, new Uint8Array([3]))
      assert.deepEqual(calls.splice(0), [['draft', 'tab', id]])
    }
  }
  tab.target = undefined
  await assert.rejects(chat.readImage({ attachmentId: 'other' }), { code: 'oa:error.forbidden' })
  await assert.rejects(chat.readImage({ row: 'a/b/7', attachmentId: 'typed' }), { code: 'oa:error.forbidden' })
  assert.deepEqual(calls, [])
})

test('图刚放回草稿就读，先等这份草稿存上；存不上也去问一次', async () => {
  const { chat, tab, calls, storage } = setup()
  const image = { type: 'uploaded_file', id: 'back', path: '/uploads/back', role: 'image', mimeType: 'image/png', size: 1, fileName: 'a.png' }
  tab.state = draftFields({ id: 'now', text: '' }, [image])
  const stored = Promise.withResolvers<void>()
  storage.save = () => stored.promise
  const reading = chat.readImage({ attachmentId: 'back' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [])
  stored.resolve()
  await reading
  assert.deepEqual(calls.splice(0), [['draft', 'tab', 'back']])
  storage.save = () => Promise.reject(new Error('存不上'))
  await chat.readImage({ attachmentId: 'back' })
  assert.deepEqual(calls, [['draft', 'tab', 'back']])
})
