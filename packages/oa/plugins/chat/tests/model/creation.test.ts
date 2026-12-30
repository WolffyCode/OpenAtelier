import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { methods, PluginFeed, type CreationItem, type CreationSnapshot } from '@openatelier/contracts-backend'
import { createChatModel, canSend, type ChatState, type CreateInput } from '../../src/client/model/index.ts'
import { failureText, isBlank, waitingMessages, working } from '../../src/client/model/composer/index.ts'
import type { HeldMessage, KeptMessage } from '../../src/client/model/composer/types.ts'
import { draft, savedDraft } from '../../src/client/plugin/draft.ts'
import { agent, fixture, flush, target } from './fixtures.ts'

const file = { type: 'uploaded_file', id: 'file', fileName: '图.png', path: '/uploads/f', mimeType: 'image/png', size: 1, role: 'image' } as const

/** It stays where it was sent, and nothing is put into the input. */
function assertFailed(state: ChatState, reason: string) {
  const [message, ...rest] = state.composer.kept
  assert.deepEqual(rest, [])
  assert.equal(message?.step, 'failed')
  assert.equal(message.text, '带图')
  assert.deepEqual(message.attachments, [file])
  assert.equal(failureText(message), reason)
  assert.equal(isBlank(state), false)
  assert.equal(state.composer.text, '')
  assert.deepEqual(state.composer.attachments, [])
}

async function restart(t: TestContext) {
  const permit = Promise.withResolvers<void>()
  const f = fixture()
  const first = createChatModel({ draftId: 'tab', text: '带图', attachments: [file] }, () => permit.promise)
  t.after(first.dispose)
  await first.connect(f.api)
  const sending = first.commands.composer.send()
  const state = savedDraft(first.getSnapshot())
  assert.equal(f.creates.length, 0)
  permit.resolve()
  await sending
  const original = f.creates[0]!
  const saved = draft({ id: 'tab', kind: 'oa:chat', state })
  const expected = { kind: 'agent' as const, idempotencyKey: original.idempotencyKey! }
  assert.deepEqual(saved.kept[0]!.creation, expected)
  const snapshot: CreationSnapshot = { ...expected, revision: 1, phase: 'accepted', agentId: agent.id, workspaceId: agent.workspaceId!, error: null }
  const releases: number[] = []
  const streams: PluginFeed<CreationItem>[] = []
  const next = fixture({
    [methods.watchCreation](query) {
      assert.deepEqual(query, expected)
      const index = streams.length
      const stream = new PluginFeed<CreationItem>(() => { releases.push(index) })
      streams.push(stream)
      return stream
    },
  })
  const model = createChatModel(saved)
  t.after(model.dispose)
  assert.equal(working(model.getSnapshot()), true)
  assert.deepEqual(waitingMessages(model.getSnapshot().composer), [])
  assert.equal(model.getSnapshot().composer.outgoing.length, 1)
  await model.connect(next.api)
  await flush()
  const give = async (value: Partial<CreationSnapshot> | null) => {
    streams.at(-1)!.push({ kind: 'snapshot', value: value && { ...snapshot, ...value } })
    await flush()
  }
  return { model, saved, streams, releases, next, original, give, state: model.getSnapshot, composer: model.commands.composer }
}

test('恢复首句先核对原键，创建期间保留气泡和工作中，接回后只结原句', async (t) => {
  const { model, state, give, next, releases } = await restart(t)
  await give({ phase: 'agent_ready', agent })
  assert.ok(working(state()))
  assert.equal(state().composer.outgoing[0]?.text, '带图')
  assert.equal(state().composer.outgoing[0]?.attachments[0]?.id, file.id)
  model.commands.composer.setText('接着写')
  await give({ phase: 'completed', agent })
  assert.deepEqual(state().session.target, target)
  assert.equal(state().composer.text, '接着写')
  assert.equal(state().composer.sending, false)
  assert.deepEqual(state().composer.kept, [])
  assert.deepEqual(releases, [0])
  assert.deepEqual([...next.creates, ...next.sends], [])
})

test('另一窗先接回同一段，撤掉本窗等待，不能重开或重复订阅', async (t) => {
  const { model, state, give, next, releases } = await restart(t)
  await give({ phase: 'accepted' })
  model.reconcile({ draftId: 'tab' }, target)
  await flush()
  assert.equal(state().composer.sending, false)
  assert.deepEqual(state().composer.outgoing, [])
  assert.deepEqual(releases, [0])
  assert.equal(next.feeds.length, 1)
  assert.deepEqual([...next.creates, ...next.sends], [])
})

test('创建失败的第一句和附件留在对话里，原失败原因可见，输入框不动', async (t) => {
  const { give, state, next } = await restart(t)
  await give({ phase: 'failed', error: '目录不可用' })
  assertFailed(state(), '目录不可用')
  assert.equal(state().session.target, null)
  assert.equal(next.creates.length, 0)
})

test('查无记录的第一句留在对话里，重试和放回再发都沿用原键', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { give, state, next, original, composer } = await restart(t)
  await give(null)
  t.mock.timers.tick(2000)
  assertFailed(state(), '第一句没送到。')
  assert.equal(next.creates.length, 0)
  Object.assign(next.handlers, { [methods.create]: async (input: CreateInput) => {
    next.creates.push(input)
    throw new Error('又没成')
  } })
  await composer.retryInitial()
  assertFailed(state(), '又没成')
  composer.restoreUnsent()
  assert.ok(isBlank(state()))
  assert.equal(state().composer.text, '带图')
  assert.deepEqual(state().composer.attachments.map(row => row.attachment), [file])
  await composer.send()
  assert.deepEqual(next.creates, [original, original])
})

for (const reason of ['查询失败', '查询超时', '结果不确定']) {
  test(reason + '时不重发也不给重试，重连接着查', async (t) => {
    const { model, give, streams, state, next, composer } = await restart(t)
    if (reason === '结果不确定') await give({ phase: 'failed', agentId: null, outcomeUnknown: true })
    else streams[0]!.end(Object.assign(new Error(reason), { code: reason === '查询超时' ? 'oa:runtime.timeout' : 'other' }))
    await flush()
    assert.ok(state().composer.unchecked)
    assert.equal(waitingMessages(state().composer)[0]?.text, '带图')
    assert.equal(canSend(state()), false)
    await composer.retryInitial()
    assert.equal(next.creates.length, 0)
    await model.connect(next.api)
    await flush()
    assert.equal(streams.length, 2)
    await give({ phase: 'completed', agent })
    assert.deepEqual(state().session.target, target)
    assert.equal(state().composer.unchecked, undefined)
    assert.equal(next.creates.length, 0)
  })
}

test('先查到空，晚到的创建接着推过来，失败的第一句接回去，只接入一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { give, state, next, releases } = await restart(t)
  await give(null)
  t.mock.timers.tick(2000)
  assertFailed(state(), '第一句没送到。')
  assert.deepEqual(releases, [])
  await give({ phase: 'accepted' })
  assert.ok(working(state()))
  assert.equal(state().composer.text, '')
  assert.equal(state().composer.outgoing.length, 1)
  await give({ phase: 'completed', agent })
  assert.deepEqual(state().session.target, target)
  assert.deepEqual(state().composer.kept, [])
  assert.deepEqual(releases, [0])
  assert.deepEqual([...next.creates, ...next.sends], [])
})

test('另一窗正在发，还没登记时查到空，登记以前不说失败，也不改存档', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { give, state } = await restart(t)
  const saved = savedDraft(state())
  await give(null)
  t.mock.timers.tick(1900)
  assert.ok(working(state()))
  assert.deepEqual(savedDraft(state()), saved)
  await give({ phase: 'accepted' })
  t.mock.timers.tick(5000)
  assert.ok(working(state()))
  assert.deepEqual(savedDraft(state()), saved)
})

for (const guess of ['说它没送到', '还没收到断开的原因'] as const) {
  test('自己正在发的那句，另一窗' + guess + '，不停下核对，断开的原因也不丢', async (t) => {
    const receipts = new PluginFeed<CreationItem>(() => {})
    const reply = Promise.withResolvers<never>()
    const f = fixture({ [methods.create]: () => reply.promise, [methods.watchCreation]: () => receipts })
    const model = createChatModel({ draftId: 'tab', text: '第一句' })
    t.after(model.dispose)
    await model.connect(f.api)
    const sending = model.commands.composer.send()
    await flush()
    const [{ creation, ...row }] = model.getSnapshot().composer.kept as [HeldMessage]
    delete row.active
    const stored: KeptMessage = guess === '说它没送到'
      ? { ...row, step: 'failed', failure: { name: 'Error', code: 'oa:chat.undelivered' } } : { ...row, creation: creation! }
    if (guess === '说它没送到') model.reconcile({ draftId: 'tab', kept: [stored] })
    reply.reject(new Error('Daemon client closed'))
    await sending
    await flush()
    if (guess !== '说它没送到') model.reconcile({ draftId: 'tab', kept: [stored] })
    assert.ok(working(model.getSnapshot()))
    receipts.end(new Error('查询失败'))
    await flush()
    const [message] = waitingMessages(model.getSnapshot().composer)
    assert.equal(message?.step, 'sent')
    assert.equal(failureText(message), '对话服务已断开，没确认送到')
  })
}

test('结果不明但原对话仍在，读到它就接回', async (t) => {
  const { give, state, next } = await restart(t)
  await give({ phase: 'failed', outcomeUnknown: true })
  assert.deepEqual(state().session.target, target)
  assert.deepEqual([...next.creates, ...next.sends], [])
})

for (const action of ['放回', '去掉']) {
  test('结果不明，原对话不在也能' + action, async (t) => {
    const { give, state, next, composer, original } = await restart(t)
    Object.assign(next.handlers, { [methods.get]: async () => null })
    await give({ phase: 'failed', outcomeUnknown: true })
    assert.ok(state().composer.unchecked)
    assert.equal(waitingMessages(state().composer)[0]?.text, '带图')
    assert.equal(next.creates.length, 0)
    if (action === '放回') {
      composer.restoreUnsent()
      assert.equal(state().composer.text, '带图')
      assert.deepEqual(state().composer.attachments.map(row => row.attachment), [file])
      await composer.send()
      const [retried] = next.creates
      assert.ok(retried?.idempotencyKey)
      assert.notEqual(retried.idempotencyKey, original.idempotencyKey)
      assert.deepEqual(next.creates, [{ ...original, idempotencyKey: retried.idempotencyKey }])
    } else {
      composer.discardUnsent()
      assert.equal(next.creates.length, 0)
    }
    assert.equal(state().composer.unchecked, undefined)
    assert.deepEqual(state().composer.kept, [])
  })
}

for (const reason of ['没有对话编号', '读对话失败']) {
  test('结果不明且' + reason + '，放回原样发送保留原键', async (t) => {
    const { give, state, next, composer, original } = await restart(t)
    Object.assign(next.handlers, { [methods.get]: async () => { throw new Error('断线') } })
    await give({ phase: 'failed', outcomeUnknown: true, agentId: reason === '没有对话编号' ? null : agent.id })
    assert.ok(state().composer.unchecked)
    await composer.retryInitial()
    assert.equal(next.creates.length, 0)
    composer.restoreUnsent()
    assert.equal(state().composer.unchecked, undefined)
    await composer.send()
    assert.deepEqual(next.creates, [original])
  })
}

test('两窗确认同一条死回执，放回后重新打开仍用同一个新键', async (t) => {
  const { model, saved, next, give, original, composer, state } = await restart(t)
  Object.assign(next.handlers, { [methods.get]: async () => null })
  const second = createChatModel(saved)
  t.after(second.dispose)
  await second.connect(next.api)
  await flush()
  await give({ phase: 'failed', outcomeUnknown: true })
  second.commands.composer.restoreUnsent()
  await second.commands.composer.send()
  await model.connect(next.api)
  await flush()
  await give({ phase: 'failed', outcomeUnknown: true })
  composer.restoreUnsent()
  const third = createChatModel(draft({ id: 'tab', kind: 'oa:chat', state: savedDraft(state()) }))
  t.after(third.dispose)
  await third.connect(next.api)
  await third.commands.composer.send()
  assert.equal(next.creates.length, 2)
  assert.notEqual(next.creates[0]?.idempotencyKey, original.idempotencyKey)
  assert.deepEqual(next.creates[0], next.creates[1])
})

test('已连着的另一窗看见首句只核对一次，改字不重查，接回时保留新稿', async (t) => {
  const { saved, next, give, streams } = await restart(t)
  const other = createChatModel({ draftId: 'tab' })
  t.after(other.dispose)
  await other.connect(next.api)
  other.reconcile(saved)
  await flush()
  assert.equal(streams.length, 2)
  other.reconcile({ ...saved, text: '新稿' })
  await flush()
  assert.equal(streams.length, 2)
  await give({ phase: 'completed', agent })
  assert.deepEqual(other.getSnapshot().session.target, target)
  assert.equal(other.getSnapshot().composer.text, '新稿')
  assert.equal(next.feeds.length, 1)
  assert.deepEqual(next.creates, [])
})

test('核对失败后可主动发送另写的稿，原句保留但不会把新对话接回老对话', async (t) => {
  const { streams, state, composer, next, original } = await restart(t)
  composer.setText('新的问题')
  streams[0]!.end(new Error('断线'))
  await flush()
  assert.ok(state().composer.unchecked)
  assert.equal(canSend(state()), true)
  await composer.send()
  assert.equal(next.creates.length, 1)
  assert.notEqual(next.creates[0]?.idempotencyKey, original.idempotencyKey)
  assert.equal(next.creates[0]?.initialPrompt, '新的问题')
  assert.equal(waitingMessages(state().composer)[0]?.text, '带图')
  assert.equal(state().composer.unchecked, undefined)
})

for (const result of ['已建好', '查不到结果'] as const) {
  test('首句等回执时服务断开，原页面先按原键核对 · ' + result, async (t) => {
    const receipts = new PluginFeed<CreationItem>(() => {})
    const keys: string[] = []
    const queries: string[] = []
    const f = fixture({
      async [methods.create](request) {
        keys.push(request.idempotencyKey!)
        if (keys.length === 1) throw new Error('Daemon client closed')
        return agent
      },
      [methods.watchCreation](query) {
        queries.push(query.idempotencyKey)
        return receipts
      },
    })
    const model = createChatModel({ text: '带图', attachments: [file] })
    t.after(model.dispose)
    const { composer } = model.commands
    await model.connect(f.api)
    const sending = composer.send()
    await flush()
    assert.deepEqual(queries, keys)
    assert.equal(keys.length, 1)
    const state = () => model.getSnapshot()
    assert.equal(state().composer.text, '')
    if (result === '已建好') {
      receipts.push({ kind: 'snapshot', value: { kind: 'agent', idempotencyKey: keys[0]!, revision: 2, phase: 'completed',
        error: null, agentId: agent.id, workspaceId: agent.workspaceId!, agent } })
    } else receipts.end(new Error('查询失败'))
    await sending
    await flush()
    assert.equal(keys.length, 1)
    if (result === '已建好') {
      assert.deepEqual(state().session.target, target)
      assert.deepEqual(state().composer.kept, [])
      assert.equal(state().composer.error, null)
    } else {
      assert.equal(failureText(state().composer.kept[0]!), '对话服务已断开，没确认送到')
      composer.restoreUnsent()
      assert.equal(state().composer.text, '带图')
      assert.deepEqual(state().composer.attachments.map(row => row.attachment), [file])
      await composer.send()
      assert.deepEqual(keys, [keys[0], keys[0]])
    }
  })
}
