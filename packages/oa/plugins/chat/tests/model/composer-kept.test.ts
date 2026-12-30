import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  attachmentField, draftAttachments, draftFields, draftInput, draftMessages, methods, PluginFeed,
  type AgentMessageReceipt, type Backend, type CreateWorkspaceRequestOptions, type CreationItem,
  type QueueSnapshot, type TabRecord,
} from '@openatelier/contracts-backend'
import { canonicalJson } from '../../src/client/model/composer/creation-key.ts'
import { canRestore, failureText, isBlank } from '../../src/client/model/composer/index.ts'
import { Sessions } from '../../src/client/plugin/sessions.ts'
import { agent, disconnected, fixture, flush, prompt, target, waiting } from './fixtures.ts'

type State = NonNullable<TabRecord['state']>
type Row = NonNullable<QueueSnapshot['data']>['items'][number]
const file = { type: 'uploaded_file', id: 'f', fileName: '附件', path: '/uploads/f', mimeType: 'text/plain', size: 2 } as const
const row = (id: string, text = id): Row => ({ id, seq: 1, text, enqueuedAt: '2026-01-01T00:00:00Z', state: 'queued',
  held: true, sender: { kind: 'user' }, attachments: [file] })

function snapshot(...items: Row[]): QueueSnapshot {
  return { status: 'ready', data: { items, byId: new Map(items.map(item => [item.id, item])), meta: { held: true } },
    hasOlder: false, loadingOlder: false, error: null, pending: new Set() }
}

/** One stored tab, changed field by field as the canvas does. Another window sees a change only after `sync`. */
function canvas(t: TestContext, initial: Partial<TabRecord> = { target }) {
  let stored: TabRecord = { id: 'tab', kind: 'oa:chat', hostId: 'h', ...initial }
  const windows: { pool: Sessions; seen: TabRecord }[] = []
  function sync() {
    for (const item of windows) {
      item.seen = structuredClone(stored)
      item.pool.reconcile([item.seen])
    }
  }
  function open(overrides: Partial<Backend> = {}, saved = async () => {}) {
    const f = fixture(overrides)
    const pool = new Sessions({
      api: f.api, connection: { online: false, subscribe: () => () => {}, reconnect: assert.fail },
      events: { close() {}, status() {}, saved, patch(_, patch) {
        const before: State = own.seen.state ?? {}
        const after: State = patch.state ?? {}
        const state: State = { ...stored.state }
        for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) delete state[key]
        for (const [key, value] of Object.entries(after)) {
          if (canonicalJson(before[key]) !== canonicalJson(value)) state[key] = value
        }
        stored = { ...stored, ...patch, state: Object.keys(state).length ? state : undefined }
        own.seen = { ...own.seen, ...patch }
      } },
    })
    const own = { pool, seen: structuredClone(stored) }
    windows.push(own)
    t.after(() => pool.dispose())
    pool.reconcile([own.seen])
    const model = pool.model(own.seen)!
    const close = () => {
      windows.splice(windows.indexOf(own), 1)
      pool.dispose()
    }
    return { f, model, composer: model.commands.composer, state: model.getSnapshot, close }
  }
  return { open, sync, messages: () => draftMessages(stored.state).map(([, message]) => message), stored: () => stored }
}

for (const outcome of ['都成功', '第一句失败'] as const) {
  test('两个窗口各发一句一样的话，回执只清自己那句：' + outcome, async (t) => {
    const tab = canvas(t)
    const replies = [Promise.withResolvers<AgentMessageReceipt>(), Promise.withResolvers<AgentMessageReceipt>()]
    const [a, b] = replies.map(reply => tab.open({ [methods.send]: () => reply.promise }))
    for (const { model, f } of [a!, b!]) await model.connect(f.api)
    a!.composer.setText('同一句')
    const first = a!.composer.send('queue')
    tab.sync()
    b!.composer.setText('同一句')
    const second = b!.composer.send('queue')
    tab.sync()
    assert.equal(tab.messages().length, 2)
    if (outcome === '都成功') replies[0]!.resolve({ messageId: '1', deliveryStatus: 'queued', guidance: '' })
    else replies[0]!.reject(disconnected)
    await first
    tab.sync()
    const failed = { text: '同一句', attachments: [], step: 'unsent' }
    const sent = { text: '同一句', attachments: [], step: 'sent' }
    assert.deepEqual(tab.messages(), outcome === '都成功' ? [sent] : [failed, sent])
    assert.equal(b!.state().composer.sending, true)
    replies[1]!.resolve({ messageId: '2', deliveryStatus: 'queued', guidance: '' })
    await second
    tab.sync()
    assert.deepEqual(tab.messages(), outcome === '都成功' ? [] : [failed])
  })
}

test('发着的那句被另一个窗口放回去改了，失败以后不盖掉改过的', async (t) => {
  const tab = canvas(t)
  const reply = Promise.withResolvers<AgentMessageReceipt>()
  const a = tab.open({ [methods.send]: () => reply.promise })
  const b = tab.open()
  for (const { model, f } of [a, b]) await model.connect(f.api)
  a.composer.setText('原句')
  const sending = a.composer.send()
  tab.sync()
  b.composer.restoreUnsent()
  b.composer.setText('原句，改过')
  tab.sync()
  reply.reject(disconnected)
  await sending
  assert.equal(a.state().composer.sending, false)
  assert.equal(draftInput(tab.stored().state)?.text, '原句，改过')
  assert.deepEqual(tab.messages(), [])
})

test('编辑排队消息先存好原文和附件再撤，存不上就不撤', async (t) => {
  const feed = new PluginFeed<QueueSnapshot>(() => {})
  const steps: unknown[] = []
  let failure: Error | undefined
  const tab = canvas(t)
  const { f, model, composer, state } = tab.open({
    [methods.watchQueue]: () => feed,
    async [methods.withdrawQueued](_, id) {
      steps.push('withdraw')
      return { withdrawn: true, item: row(id) }
    },
  }, async () => {
    steps.push(tab.messages())
    if (failure) throw failure
  })
  await model.connect(f.api)
  feed.push(snapshot(row('一')))
  await flush()
  failure = new Error('没存上')
  await composer.editQueued!('一')
  assert.equal(state().composer.queueError?.message, '没存上')
  assert.deepEqual([state().composer.text, tab.messages()], ['', []])
  failure = undefined
  await composer.editQueued!('一')
  const held = [{ text: '一', attachments: [file], step: 'withdrawing', queuedId: '一' }]
  assert.deepEqual(steps, [held, held, 'withdraw'])
  assert.deepEqual([state().composer.text, state().composer.attachments[0]?.attachment, tab.messages()], ['一', file, []])
})

test('撤回没有回执：还在队列里就不给放回，不在了才给人核对，已经发走就收掉', async (t) => {
  const tab = canvas(t)
  const original = tab.open({
    [methods.watchQueue]: () => first,
    [methods.withdrawQueued]: () => Promise.reject(disconnected),
  })
  const first = new PluginFeed<QueueSnapshot>(() => {})
  await original.model.connect(original.f.api)
  first.push(snapshot(row('一')))
  await flush()
  await original.composer.editQueued!('一')
  assert.deepEqual(waiting(original.state()), [])
  original.composer.restoreUnsent()
  original.composer.discardUnsent()
  assert.equal(original.state().composer.text, '')
  assert.equal(tab.messages().length, 1)
  original.close()

  const feed = new PluginFeed<QueueSnapshot>(() => {})
  const { f, model, composer, state } = tab.open({ [methods.watchQueue]: () => feed })
  await model.connect(f.api)
  assert.deepEqual(waiting(state()), [], '队列还没读出来，不能当它不在')
  feed.push({ ...snapshot(), status: 'error', data: null, error: new Error('读不出') })
  await flush()
  assert.deepEqual(waiting(state()), [])
  feed.push(snapshot(row('一')))
  await flush()
  assert.deepEqual(waiting(state()), [])
  feed.push(snapshot())
  await flush()
  assert.deepEqual(waiting(state()), ['一'])
  assert.deepEqual([state().composer.text, f.sends.length], ['', 0])

  const reader = f.feeds[0]!
  reader.snapshot()
  reader.live(1, prompt('一', '一'))
  await flush()
  assert.deepEqual([waiting(state()), tab.messages(), state().composer.text], [[], [], ''])
  composer.restoreUnsent()
  assert.equal(state().composer.text, '')
})

test('撤回没有回执，再点一次编辑成功，只剩输入框里那一份', async (t) => {
  const feed = new PluginFeed<QueueSnapshot>(() => {})
  let attempts = 0
  const tab = canvas(t)
  const { f, model, composer, state } = tab.open({
    [methods.watchQueue]: () => feed,
    async [methods.withdrawQueued](_, id) {
      if (++attempts === 1) throw disconnected
      return { withdrawn: true, item: row(id) }
    },
  })
  await model.connect(f.api)
  feed.push(snapshot(row('一')))
  await flush()
  await composer.editQueued!('一')
  await composer.editQueued!('一')
  feed.push(snapshot())
  await flush()
  assert.deepEqual([state().composer.text, tab.messages()], ['一', []])
})

test('确认已经在发，撤掉预存的那份，不回填', async (t) => {
  const feed = new PluginFeed<QueueSnapshot>(() => {})
  const tab = canvas(t)
  const { f, model, composer, state } = tab.open({
    [methods.watchQueue]: () => feed,
    [methods.withdrawQueued]: async () => ({ withdrawn: false, reason: 'already_dispatching' }),
  })
  await model.connect(f.api)
  feed.push(snapshot(row('一')))
  await flush()
  await composer.editQueued!('一')
  feed.push(snapshot())
  await flush()
  assert.deepEqual([state().composer.text, waiting(state()), tab.messages()], ['', [], []])
})

test('两个窗口同时各编辑一条，两份原文和附件都找得回来', async (t) => {
  const tab = canvas(t)
  const windows = ['一', '二'].map((id) => {
    const feed = new PluginFeed<QueueSnapshot>(() => {})
    const reply = Promise.withResolvers<void>()
    const page = tab.open({ [methods.watchQueue]: () => feed, async [methods.withdrawQueued]() {
      await reply.promise
      return { withdrawn: true, item: row(id) }
    } })
    return { ...page, id, feed, reply }
  })
  for (const { model, f, feed } of windows) {
    await model.connect(f.api)
    feed.push(snapshot(row('一'), row('二')))
  }
  await flush()
  const edits = windows.map(({ composer, id }) => composer.editQueued!(id))
  tab.sync()
  for (const { reply } of windows) reply.resolve()
  await Promise.all(edits)
  tab.sync()
  for (const { feed } of windows) feed.push(snapshot())
  await flush()
  const [a] = windows
  const text = draftInput(tab.stored().state)?.text ?? ''
  assert.deepEqual([text, ...waiting(a!.state())].filter(Boolean).sort(), ['一', '二'])
  a!.composer.restoreUnsent()
  a!.composer.restoreUnsent()
  assert.deepEqual(a!.state().composer.attachments.map(item => item.attachment), [file])
})

test('文件在传或没传上时不能放回旧稿，传好再放，文件跟着新句走', async (t) => {
  const tab = canvas(t, { target, state: { input: { id: 'current', text: '新句' },
    'message:old': { text: '旧句', attachments: [], step: 'sent' } } })
  const { f, model, composer, state } = tab.open()
  await model.connect(f.api)
  const upload = Promise.withResolvers<{ failure: typeof disconnected }>()
  const adding = composer.addFiles!([new File(['a'], '附件')], () => upload.promise)
  for (const step of ['uploading', 'failed']) {
    assert.equal(state().composer.attachments[0]?.upload, step)
    assert.equal(canRestore(state().composer), false)
    composer.restoreUnsent()
    assert.deepEqual([state().composer.text, waiting(state())], ['新句', ['旧句']])
    upload.resolve({ failure: disconnected })
    await adding
  }
  await composer.retryAttachment!(state().composer.attachments[0]!.localId, async () => ({ requestId: 'f', file, error: null }))
  composer.restoreUnsent()
  assert.deepEqual([state().composer.text, state().composer.attachments], ['旧句', []])
  assert.deepEqual(tab.messages(), [{ text: '新句', attachments: [file], step: 'unsent' }])
  assert.notEqual(state().composer.kept[0]?.id, 'current')
  assert.equal(tab.stored().state?.[attachmentField('current', file.id)], undefined)
})

const noWorkspace = { requestId: 'list', entries: [], emptyProjects: [], pageInfo: { hasMore: false, prevCursor: null, nextCursor: null } }

test('新目录第一句丢了回执、重开后目录已登记，同稿仍用原入口和原键，改过才重算', async (t) => {
  const requests: CreateWorkspaceRequestOptions[] = []
  const tab = canvas(t, { state: { source: { kind: 'directory', path: '/repo' }, provider: 'codex' } })
  const createWorkspace = async (input: CreateWorkspaceRequestOptions) => {
    requests.push(input)
    throw disconnected
  }
  const original = tab.open({ [methods.workspaces]: async () => noWorkspace, [methods.createWorkspace]: createWorkspace })
  await original.model.connect(original.f.api)
  await flush()
  original.composer.setText('第一句')
  await original.composer.send()
  assert.equal(requests.length, 1)
  assert.deepEqual(waiting(original.state()), ['第一句'])
  original.close()

  const registered = { ...noWorkspace, entries: [{ id: 'new', workspaceDirectory: '/repo', activityAt: '2026-01-01T00:00:00Z' }] }
  const creates: unknown[] = []
  const { f, model, composer, state } = tab.open({
    [methods.workspaces]: async () => registered as never,
    [methods.createWorkspace]: createWorkspace,
    async [methods.create](input) {
      creates.push(input.workspaceId)
      throw disconnected
    },
  })
  await model.connect(f.api)
  await flush()
  assert.ok('workspaceId' in state().choices.opening!)
  await composer.retryInitial()
  assert.deepEqual(requests[1], requests[0])
  composer.restoreUnsent()
  composer.setText('改过')
  await composer.send()
  assert.deepEqual(creates, ['new'])
  composer.restoreUnsent()
  composer.setText('第一句')
  await composer.send()
  assert.deepEqual(requests[2], requests[0], '中间试过别的，原来那句还是原来的请求')
  model.commands.choices.setProvider('claude')
  await composer.retryInitial()
  assert.equal(requests.length, 3)
  assert.equal(creates.length, 2)
})

test('0.6.0 存下的草稿照样打得开，不认识的旧字段不影响输入和发送', async (t) => {
  const tab = canvas(t, { target, state: { text: '在写的', pending: '待确认', unsent: { text: '没送出', attachments: [file] },
    first: 'x', 'message:bad': 'x', 'message:half': { text: '缺附件', step: 'sent' } } })
  const { f, model, composer, state } = tab.open()
  await model.connect(f.api)
  assert.deepEqual([state().composer.text, state().composer.kept], ['', []])
  assert.deepEqual(f.sends, [])
  composer.setText('现在打的字')
  await composer.send()
  assert.deepEqual(f.sends.map(args => args[1]), ['现在打的字'])
  assert.equal(tab.stored().state, undefined)
})

test('两个窗口各开一稿，正文和稿号以后到的为准，迟到的旧附件只写旧格', async (t) => {
  const tab = canvas(t, { target })
  const a = tab.open()
  const b = tab.open()
  for (const item of [a, b]) await item.model.connect(item.f.api)
  const upload = Promise.withResolvers<void>()
  a.composer.setText('甲')
  const old = a.state().composer.inputId!
  const add = a.composer.addFiles!([new File(['a'], '说明.txt')], async () => {
    await upload.promise
    return { requestId: 'old', file, error: null }
  })
  b.composer.setText('乙')
  const current = b.state().composer.inputId!
  assert.notEqual(old, current)
  const second = { ...file, id: 'b', fileName: '第二件' }
  await b.composer.addFiles!([new File(['b'], '第二件')], async () => ({ requestId: 'b', file: second, error: null }))
  upload.resolve()
  await add
  assert.deepEqual(draftInput(tab.stored().state), { id: current, text: '乙' })
  assert.deepEqual(tab.stored().state?.[attachmentField(old, file.id)], { ...file, position: 0 })
  assert.deepEqual(draftAttachments(tab.stored().state), [{ ...second, position: 0 }])
  tab.sync()
  assert.equal(a.state().composer.detached?.[0]?.attachment?.id, file.id)
  assert.equal(b.state().composer.detached?.length ?? 0, 0)
  a.composer.setText('乙改字')
  assert.deepEqual(tab.stored().state?.[attachmentField(old, file.id)], { ...file, position: 0 })
  assert.equal(a.state().composer.inputId, current)
  await a.composer.send()
  assert.deepEqual(a.f.sends[0]![2]!.attachments, [second])
  assert.deepEqual(draftAttachments({ ...tab.stored().state, input: { id: old, text: '甲晚到的字' } }), [{ ...file, position: 0 }])
  assert.equal(tab.stored().state?.[attachmentField(current, second.id)], undefined)
  assert.equal(draftInput(tab.stored().state), undefined)
})

for (const adopt of [true, false]) {
  test('远端换稿后上传完成，选文件的窗口决定是否加到新稿 ' + adopt, async (t) => {
    const tab = canvas(t, { target, state: { ...draftFields({ id: 'before', text: '同一句' }, []),
      'message:old': { text: '同一句', attachments: [], step: 'sent' } } })
    const a = tab.open()
    const b = tab.open()
    for (const item of [a, b]) await item.model.connect(item.f.api)
    const upload = Promise.withResolvers<void>()
    const add = a.composer.addFiles!([new File(['a'], '说明.txt')], async () => {
      await upload.promise
      return { requestId: 'a', file, error: null }
    })
    tab.sync()
    b.composer.restoreUnsent()
    tab.sync()
    const id = a.state().composer.inputId
    assert.ok(id && id !== 'before')
    const snapshot = tab.stored()
    upload.resolve()
    await add
    assert.equal(tab.stored(), snapshot)
    assert.deepEqual(a.state().composer.attachments, [])
    const detached = a.state().composer.detached![0]!
    assert.equal(detached.attachment?.id, file.id)
    if (adopt) a.composer.adoptAttachment!(detached.localId)
    else a.composer.removeAttachment!(detached.localId)
    assert.equal(a.state().composer.detached!.length, 0)
    assert.equal(a.state().composer.inputId, id)
    await a.composer.send()
    assert.deepEqual(a.f.sends[0]![2]!.attachments, adopt ? [file] : [])
    assert.equal(tab.stored().state?.[attachmentField(id, file.id)], undefined)
  })
}

test('选文件就有稿号，改字沿用，提交时另取待确认消息编号，回执到达后清掉该稿', async (t) => {
  const tab = canvas(t, { target })
  const reply = Promise.withResolvers<AgentMessageReceipt>()
  const { model, f, composer, state } = tab.open({ [methods.send]: () => reply.promise })
  await model.connect(f.api)
  const added = composer.addFiles!([new File(['file'], file.fileName)], async () => ({ file, error: null, requestId: 'up' }))
  const id = state().composer.inputId
  assert.ok(id)
  await added
  composer.setText('写点说明')
  assert.deepEqual(draftInput(tab.stored().state), { id, text: '写点说明' })
  assert.deepEqual(draftAttachments(tab.stored().state), [{ ...file, position: 0 }])
  const sending = composer.send()
  assert.equal(draftInput(tab.stored().state), undefined)
  assert.equal(tab.stored().state?.[attachmentField(id, file.id)], undefined)
  const waitingId = state().composer.kept[0]!.id
  assert.notEqual(waitingId, id)
  assert.deepEqual(draftMessages(tab.stored().state), [[waitingId, { text: '写点说明', attachments: [file], step: 'sent' }]])
  composer.setText('下一稿')
  const next = state().composer.inputId
  assert.ok(next && next !== id)
  reply.resolve({ messageId: 'received' })
  await sending
  assert.deepEqual(tab.stored().state, draftFields({ id: next, text: '下一稿' }, []))
})

test('文件还在上传时选择加到新稿，上传完成时只挂到明确选择的那稿', async (t) => {
  const tab = canvas(t, { target, state: { ...draftFields({ id: 'old', text: '在写' }, []),
    'message:earlier': { text: '上句', attachments: [], step: 'sent' } } })
  const a = tab.open()
  const b = tab.open()
  const response = Promise.withResolvers<void>()
  const pending = a.composer.addFiles!([new File(['a'], '说明.txt')], async () => {
    await response.promise
    return { requestId: 'upload', file, error: null }
  })
  b.composer.restoreUnsent()
  tab.sync()
  const dropped = a.state().composer.detached![0]!
  assert.equal(dropped.upload, 'uploading')
  a.composer.adoptAttachment!(dropped.localId)
  assert.equal(a.state().composer.attachments[0]!.upload, 'uploading')
  response.resolve()
  await pending
  tab.sync()
  assert.deepEqual(draftAttachments(tab.stored().state), [{ ...file, position: 0 }])
  assert.deepEqual(b.state().composer.attachments.map(row => row.attachment), [file])
  assert.equal(a.state().composer.detached?.length, 0)
})

test('撤回排队消息期间选了文件，撤回的正文和附件另存，不混进正在上传的稿', async (t) => {
  const queue = new PluginFeed<QueueSnapshot>(() => {})
  const reply = Promise.withResolvers<void>()
  const uploading = Promise.withResolvers<void>()
  const tab = canvas(t)
  const { f, model, composer, state } = tab.open({
    [methods.watchQueue]: () => queue,
    async [methods.withdrawQueued]() { await reply.promise; return { withdrawn: true, item: row('一') } },
  })
  await model.connect(f.api)
  queue.push(snapshot(row('一')))
  await flush()
  const editing = composer.editQueued!('一')
  await flush()
  const other = { ...file, id: 'other', fileName: '刚选的' }
  const adding = composer.addFiles!([new File(['b'], other.fileName)], async () => {
    await uploading.promise
    return { requestId: 'other', file: other, error: null }
  })
  reply.resolve()
  await editing
  assert.deepEqual(tab.messages(), [{ text: '一', attachments: [file], step: 'unsent' }])
  assert.equal(state().composer.text, '')
  assert.equal(state().composer.attachments[0]?.upload, 'uploading')
  uploading.resolve()
  await adding
  assert.deepEqual(draftAttachments(tab.stored().state), [{ ...other, position: 0 }])
})

test('几件附件倒着传完，两个窗口、重开以后和发出去的都按选的先后', async (t) => {
  const tab = canvas(t)
  const a = tab.open()
  const b = tab.open()
  await a.model.connect(a.f.api)
  const names = ['一', '二', '三']
  const uploads = names.map(() => Promise.withResolvers<void>())
  const added = a.composer.addFiles!(names.map(name => new File([name], name)), async ({ name }) => {
    await uploads[names.indexOf(name)]!.promise
    return { requestId: name, file: { ...file, id: name, fileName: name }, error: null }
  })
  const shown = ({ state }: typeof a) => state().composer.attachments.map(row => row.attachment?.fileName ?? '正在传')
  for (const [index, expected] of [[2, ['三']], [1, ['二', '三']], [0, names]] as const) {
    uploads[index]!.resolve()
    await flush()
    tab.sync()
    assert.deepEqual(shown(b), expected)
    assert.deepEqual(shown(a).filter(name => name !== '正在传'), expected)
  }
  await added
  a.composer.removeAttachment!(a.state().composer.attachments[0]!.localId)
  await a.composer.addFiles!([new File(['四'], '四')], async () => ({ requestId: '四', file: { ...file, id: '四', fileName: '四' }, error: null }))
  tab.sync()
  for (const item of [a, b, tab.open()]) assert.deepEqual(shown(item), ['二', '三', '四'])
  a.composer.setText('看图')
  await a.composer.send()
  assert.deepEqual(a.f.sends[0]![2]!.attachments?.map(item => 'fileName' in item && item.fileName), ['二', '三', '四'])
})

for (const cause of ['CLI 拒绝', '服务断开'] as const) {
  test('第一句没成，两个窗口和重开以后都留在对话里，存档没有 CLI 原话，重试成功不留痕迹 · ' + cause, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const tab = canvas(t, { state: { provider: 'codex' } })
    const attempts: unknown[] = []
    const calls: Partial<Backend> = {
      async [methods.create](input) {
        attempts.push(input)
        if (attempts.length > 1) return agent
        throw new Error(cause === 'CLI 拒绝' ? '/private/secret 打不开' : 'Daemon client closed')
      },
      [methods.watchCreation]: () => { const receipts = new PluginFeed<CreationItem>(() => {}); receipts.push({ kind: 'snapshot', value: null }); return receipts },
    }
    const a = tab.open(calls)
    const b = tab.open(calls)
    for (const { model, f } of [a, b]) await model.connect(f.api)
    a.composer.setText('第一句')
    await a.composer.send()
    await flush()
    t.mock.timers.tick(2000)
    a.composer.setText('另写的')
    tab.sync()
    const c = tab.open(calls)
    await c.model.connect(c.f.api)
    await flush()
    const fixed = cause === 'CLI 拒绝' ? '消息未送达，请核对后重试。' : '对话服务已断开，第一句没送到。'
    for (const [item, reason] of [[a, cause === 'CLI 拒绝' ? '/private/secret 打不开' : fixed], [b, fixed], [c, fixed]] as const) {
      const { composer } = item.state()
      assert.deepEqual(composer.kept.map(({ text, step }) => [text, step]), [['第一句', 'failed']])
      assert.equal(failureText(composer.kept[0]!), reason)
      assert.equal(composer.text, '另写的')
      assert.equal(isBlank(item.state()), false)
    }
    assert.doesNotMatch(JSON.stringify(tab.stored()), /secret|没送到/)
    assert.equal(attempts.length, 1)
    await b.composer.retryInitial()
    tab.sync()
    assert.deepEqual(attempts, [attempts[0], attempts[0]])
    assert.deepEqual(tab.messages(), [])
    for (const { state } of [a, b, c]) {
      assert.deepEqual(state().session.target, target)
      assert.deepEqual(state().composer.kept, [])
      assert.equal(state().composer.error, null)
      assert.equal(state().composer.text, '另写的')
    }
  })
}

test('重试第一句仍占原来的待确认格，成功只结这一格', async (t) => {
  const tab = canvas(t, { state: { provider: 'codex', 'message:retry': { text: '原句', attachments: [], step: 'sent' } } })
  const answer = Promise.withResolvers<Awaited<ReturnType<Backend[typeof methods.create]>>>()
  const { f, model, composer, state } = tab.open({ [methods.create]: () => answer.promise })
  await model.connect(f.api)
  const retry = composer.retryInitial()
  assert.deepEqual(state().composer.kept.map(item => [item.id, item.active]), [['retry', true]])
  assert.deepEqual(draftMessages(tab.stored().state).map(([id]) => id), ['retry'])
  answer.resolve({ ...agent, status: 'running' })
  await retry
  assert.deepEqual(tab.messages(), [])
})

test('只选文件没写字，移掉最后一件时另一窗刚传好的文件仍在同一稿', async (t) => {
  const tab = canvas(t, { target, state: draftFields({ id: 'same', text: '' }, [file]) })
  const a = tab.open()
  const b = tab.open()
  const next = { ...file, id: 'next', fileName: '第二件' }
  await b.composer.addFiles!([new File(['b'], next.fileName)], async () => ({ requestId: 'next', file: next, error: null }))
  a.composer.removeAttachment!(file.id)
  tab.sync()
  assert.deepEqual(draftAttachments(tab.stored().state), [{ ...next, position: 1 }])
  for (const item of [a, b]) {
    assert.deepEqual(item.state().composer.attachments.map(row => row.attachment), [next])
    assert.equal(item.state().composer.detached?.length ?? 0, 0)
  }
})
