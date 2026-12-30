import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginConnection, ModelEvents } from '@openatelier/frontend-plugin-kernel'
import { chatKey, Sessions } from '../../src/client/plugin/sessions.ts'
import { agent, fixture, flush, target, waiting } from '../model/fixtures.ts'
import { draftInput, methods } from '@openatelier/contracts-backend'
import type { TabRecord } from '@openatelier/frontend-canvas'

function sessions(connection: PluginConnection, events: ModelEvents, api = fixture().api) {
  return new Sessions({ api, connection, events })
}
const idle: PluginConnection = { online: false, subscribe: () => () => {}, reconnect() {} }

const originalTarget = { workspaceId: 'work', agentId: 'original' }
const a = { kind: 'oa:chat', id: 'one', hostId: 'local', target: originalTarget } as const
const b = { ...a, id: 'two' }
const c = { ...b, id: 'three', target: { ...originalTarget, agentId: 'other' } }

test('two tabs share a native model, draft and lifetime while another agent is independent', () => {
  let count = 0
  const connection: PluginConnection = { online: false, subscribe() { count++; return () => { count-- } }, reconnect() {} }
  const patches: string[][] = []
  const pool = sessions(connection, { close() {}, patch(ids) { patches.push([...ids]) }, status() {}, saved: async () => {} })
  pool.reconcile([a, b, c])
  const original = pool.model(a)!
  assert.equal(original.getSnapshot().session.hostId, a.hostId)
  assert.deepEqual(Object.keys(original.commands).sort(), ['choices', 'composer', 'requests', 'session', 'timeline'])
  assert.deepEqual([...pool.exposed].sort(), ['commands', 'getSnapshot', 'subscribe'])
  assert.equal(pool.model(b), original)
  original.commands.composer.setText('one edit')
  assert.deepEqual(patches, [['one', 'two']])
  assert.equal(pool.model(b)?.getSnapshot().composer.text, 'one edit')
  assert.equal(pool.model(c)?.getSnapshot().composer.text, '')
  pool.reconcile([b, c])
  assert.equal(pool.model(b), original)
  original.commands.composer.setText('two edits')
  assert.deepEqual(patches[1], ['two'])
  pool.reconcile([c])
  assert.equal(pool.model(b), undefined)
  original.commands.composer.setText('ignored')
  assert.equal(patches.length, 2)
  pool.dispose()
  assert.equal(count, 0)
})

test('native identities survive workspace moves but never alias drafts or other hosts', () => {
  assert.notEqual(chatKey(a), chatKey({ ...a, hostId: 'other' }))
  assert.equal(chatKey(a), chatKey({ ...a, target: { ...originalTarget, workspaceId: 'other' } }))
  assert.notEqual(chatKey(a), chatKey({ id: chatKey(a) }))
  assert.notEqual(chatKey({ id: 'one' }), chatKey({ id: 'two' }))
})

test('a rejected layout write never hides the live draft from a close check', () => {
  const rejected: unknown[] = []
  const pool = sessions(idle, {
    close() {}, patch(_ids, patch) { rejected.push(patch.state) }, status() {}, saved: async () => {},
  })
  const blank = { kind: 'oa:chat' as const, id: 'blank' }
  pool.reconcile([blank])
  const model = pool.model(blank)!
  for (const count of [90, 5]) {
    const text = '未发草稿'.repeat(count)
    model.commands.composer.setText(text)
    assert.deepEqual(pool.unfinished(blank), ['新对话 · 没保存'])
    assert.equal(model.getSnapshot().composer.text, text)
    assert.deepEqual(rejected.at(-1), { input: { id: model.getSnapshot().composer.inputId, text } })
  }
  model.commands.composer.setText('')
  assert.deepEqual(pool.unfinished({ ...blank, state: { input: { id: 'x', text: 'old' } } }), [])
  pool.dispose()
})

test('a copied unsent tab retains the selection and text, not the creation identity', () => {
  const pool = sessions(idle, { close() {}, patch() {}, status() {}, saved: async () => {} })
  const first = { kind: 'oa:chat' as const, id: 'first', state: { provider: 'demo', input: { id: 'x', text: 'first draft' } } }
  const copy = { ...first, id: 'copy' }
  pool.reconcile([first, copy])
  for (const tab of [first, copy]) {
    const state = pool.model(tab)!.getSnapshot()
    assert.equal(state.composer.draftId, tab.id)
    assert.equal(state.composer.text, 'first draft')
    assert.equal(state.choices.draft.provider, 'demo')
  }
  pool.dispose()
})

test('a remote edit replaces a changed draft only, without echoing the state or overwriting a rejected local edit', () => {
  const patches: unknown[] = []
  const pool = sessions(idle,
    { close() {}, patch(_, patch) { patches.push(patch.state) }, status() {}, saved: async () => {} })
  const tab = { id: 'draft', kind: 'oa:chat' as const, state: { input: { id: 'x', text: 'first' }, provider: 'example' } }
  pool.reconcile([tab])
  const model = pool.model(tab)!
  model.commands.composer.setText('local')
  pool.reconcile([structuredClone(tab)])
  assert.equal(model.getSnapshot().composer.text, 'local')
  const incoming = { ...tab, state: { ...tab.state, input: { id: 'x', text: 'remote' }, provider: 'other' } }
  pool.reconcile([incoming])
  assert.equal(pool.model(incoming), model)
  assert.equal(model.getSnapshot().composer.text, 'remote')
  assert.equal(model.getSnapshot().choices.draft.provider, 'other')
  assert.deepEqual(patches, [{ ...tab.state, input: { id: 'x', text: 'local' } }])
  pool.dispose()
})

test('a remote first send attaches the same draft model without sending, remounting or echoing', async (t) => {
  const f = fixture()
  let attached = 0
  let patches = 0
  const pool = sessions({ online: false, subscribe() { attached++; return () => {} }, reconnect() {} },
    { close() {}, patch() { patches++ }, status() {}, saved: async () => {} })
  t.after(() => pool.dispose())
  const tab = { id: 'draft', kind: 'oa:chat' as const, state: { input: { id: 'x', text: 'first' }, provider: 'codex' } }
  pool.reconcile([tab])
  const model = pool.model(tab)!
  await model.connect(f.api)
  const pending = { ...tab, state: { provider: 'codex', 'message:one': { text: 'first', attachments: [], step: 'sent' } } }
  pool.reconcile([pending])
  assert.deepEqual(waiting(model.getSnapshot()), ['first'])
  assert.equal(model.getSnapshot().composer.sending, false)
  const opened = { ...tab, state: undefined, target }
  pool.reconcile([opened])
  await flush()
  assert.equal(pool.model(opened), model)
  assert.equal(attached, 1)
  assert.equal(patches, 0)
  assert.deepEqual(model.getSnapshot().composer.kept, [])
  assert.deepEqual(model.getSnapshot().session.target, target)
  assert.equal(model.getSnapshot().session.agent?.id, target.agentId)
  assert.equal(f.feeds.length, 1)
  assert.deepEqual([f.creates.length, f.sends.length], [0, 0])
})

test('a native child opens with its own workspace and matching parent address only', async () => {
  const pool = sessions(idle, { close() {}, patch() {}, status() {}, saved: async () => {} })
  pool.reconcile([a])
  // The parent address names the conversation server, which the model learns when it connects.
  const parent = { ...agent, id: a.target.agentId }
  await pool.model(a)!.connect(fixture({ [methods.get]: async () => ({ agent: parent, project: null }) }).api)
  const events: unknown[] = []
  const stop = pool.observe(a, { closeSelf() {}, status() {}, update() {}, open(_, tab) { events.push(tab.target) } })
  const child = { ...agent, id: 'child', workspaceId: 'another', labels: { 'paseo.parent-agent-id': a.target.agentId } }
  assert.equal(pool.openChild(a, { ...child, labels: {} }), false)
  assert.equal(pool.openChild(a, { ...child, labels: { ...child.labels, 'paseo.parent-server-id': 'elsewhere' } }), false)
  assert.equal(pool.openChild(a, child), true)
  const { workspaceId, ...solo } = child
  assert.equal(pool.openChild(a, solo), true)
  assert.deepEqual(events, [
    { workspaceId: 'another', agentId: 'child' },
    { agentId: 'child' },
  ])
  stop()
  pool.dispose()
})

test('a local first send echoed through the layout never replaces its own agent or opens a second stream', async (t) => {
  const f = fixture()
  let tab: TabRecord = { id: 'draft', kind: 'oa:chat' }
  const pool = sessions(idle, {
    close() {}, patch(_, patch) { tab = { ...tab, ...patch }; pool.reconcile([tab]) }, status() {}, saved: async () => {},
  })
  t.after(() => pool.dispose())
  pool.reconcile([tab])
  const model = pool.model(tab)!
  await model.connect(f.api)
  model.commands.composer.setText('first')
  await model.commands.composer.send()
  await flush()
  assert.equal(pool.model(tab), model)
  assert.deepEqual(f.calls, ['bootstrap', 'watch'])
  assert.equal(f.feeds.length, 1)
  assert.equal(f.creates.length, 1)
  assert.equal(tab.state, undefined)
  assert.equal(tab.target?.agentId, f.feeds[0]?.agentId)
})

test('an unsent message restores its text and error identity without persisting remote diagnostics or replaying', async (t) => {
  const failure = { name: 'TestFailure', code: 'notSent', message: 'private diagnostic', extra: 'sensitive' }
  const f = fixture({ [methods.send]: async () => { throw failure } })
  let saved: TabRecord = { id: 'sample', kind: 'oa:chat', target }
  function open() {
    const pool = sessions(idle, {
      close() {}, patch(_, patch) { saved = { ...saved, ...patch } }, status() {}, saved: async () => {},
    })
    t.after(() => pool.dispose())
    pool.reconcile([saved])
    return pool.model(saved)!
  }
  const first = open()
  await first.connect(f.api)
  first.commands.composer.setText('first')
  const pending = first.commands.composer.send()
  first.commands.composer.setText('second')
  await pending
  assert.deepEqual(first.getSnapshot().composer.error, failure)
  const text = draftInput(saved.state)?.text
  const { input, failure: reason, ...messages } = saved.state!
  assert.deepEqual(input, { id: first.getSnapshot().composer.inputId, text })
  assert.deepEqual([text, reason], ['second', { name: 'TestFailure', code: 'notSent' }])
  assert.deepEqual(Object.values(messages), [{ text: 'first', attachments: [], step: 'unsent' }])
  const second = open()
  const fresh = fixture()
  await second.connect(fresh.api)
  assert.equal(second.getSnapshot().composer.text, 'second')
  assert.deepEqual(waiting(second.getSnapshot()), ['first'])
  assert.equal(second.getSnapshot().composer.error?.code, 'notSent')
  assert.equal(fresh.sends.length, 0)
})

test('the native workspace replaces missing or stale tab metadata on every shared tab without reattaching', async (t) => {
  const f = fixture()
  const updates: unknown[] = []
  const pool = sessions(idle, {
    close() {}, patch(ids, patch) { updates.push([[...ids], patch.target]) }, status() {}, saved: async () => {},
  })
  t.after(() => pool.dispose())
  const { workspaceId, ...identity } = target
  const first = { ...a, target: identity }
  const second = { ...b, target: { ...identity, workspaceId: 'stale' } }
  pool.reconcile([first, second])
  const model = pool.model(first)!
  await model.connect(f.api)
  assert.equal(model.getSnapshot().session.error, null)
  assert.equal(pool.model(second), model)
  const moved = { ...agent, workspaceId: 'other' }
  f.feeds[0]!.snapshot(moved)
  await flush()
  assert.equal(model.getSnapshot().session.agent, moved)
  const { workspaceId: removed, ...withoutWorkspace } = agent
  f.feeds[0]!.snapshot(withoutWorkspace)
  await flush()
  assert.equal(model.getSnapshot().session.agent, withoutWorkspace)
  assert.deepEqual(updates, [[['one', 'two'], target], [['one', 'two'], { ...identity, workspaceId: 'other' }],
    [['one', 'two'], identity]])
  assert.equal(f.feeds.length, 1)
  assert.equal(f.feeds[0]?.releases, 0)
})

test('a failed stop is shown locally and never persisted as a failed send', async (t) => {
  const failure = { name: 'CancelError', message: 'stop refused', code: 'NOT_STOPPED' }
  const f = fixture({ [methods.cancel]: async () => { throw failure } })
  const saved: unknown[] = []
  const pool = sessions(idle, {
    close() {}, patch(_, patch) { saved.push(patch.state) }, status() {}, saved: async () => {},
  })
  t.after(() => pool.dispose())
  const tab = { ...a, target }
  pool.reconcile([tab])
  const model = pool.model(tab)!
  await model.connect(f.api)
  f.feeds[0]!.snapshot({ ...agent, status: 'running' })
  await flush()
  await model.commands.composer.stop()
  model.commands.composer.setText('new draft')
  assert.deepEqual(saved, [{ input: { id: model.getSnapshot().composer.inputId, text: 'new draft' } }])
  assert.deepEqual(model.getSnapshot().composer.stopError, failure)
  assert.equal(model.getSnapshot().composer.error, null)
})

for (const before of [true, false]) {
  for (const kept of [a, b]) {
    test(`opening a second view keeps the shared draft across reload, typed first ${before}, keep ${kept.id}`, () => {
      const first = { ...a, reading: { row: 'e/2', offset: -1 } }
      const second = { ...b, reading: { row: 'e/5', offset: 7 } }
      let records: TabRecord[] = [first]
      function windowPool() {
        const pool = sessions(idle, {
          close() {}, patch(ids, patch) {
            records = records.map(tab => ids.has(tab.id) ? { ...tab, ...patch } : tab)
            pool.reconcile(records)
          }, status() {}, saved: async () => {},
        })
        pool.reconcile(records)
        return pool
      }
      const pool = windowPool()
      const original = pool.model(first)!
      const text = '来自甲的草稿'
      if (before) original.commands.composer.setText(text)
      records = [second, ...records]
      pool.reconcile(records)
      assert.equal(pool.model(second), original)
      if (!before) original.commands.composer.setText(text)
      assert.equal(original.getSnapshot().composer.text, text)
      const input = { id: original.getSnapshot().composer.inputId, text }
      assert.deepEqual(records.map(tab => [tab.id, tab.reading, tab.state]), [
        ['two', second.reading, { input }], ['one', first.reading, { input }],
      ])
      records = records.filter(tab => tab.id === kept.id)
      pool.reconcile(records)
      pool.dispose()
      records = JSON.parse(JSON.stringify(records))
      const restored = windowPool()
      assert.equal(restored.model(kept)?.getSnapshot().composer.text, text)
      restored.dispose()
    })
  }
}

for (const timing of ['before', 'after'] as const) {
  for (const outcome of ['success', 'failure', 'disconnect'] as const) {
    test(`undo last tab: first delivery ${outcome} ${timing} undo preserves the next draft`, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] })
      const pending = Promise.withResolvers<typeof agent>()
      const life = new AbortController()
      const attempts: unknown[] = []
      const f = fixture({ [methods.create]: async (input) => {
        attempts.push(input)
        return attempts.length === 1 ? pending.promise : agent
      } })
      const pool = sessions({ online: true, subscribe(listener) {
        void listener(true)
        const offline = () => { void listener(false, { name: 'Error', message: '连接断了', code: 'oa:error.disconnected' }) }
        life.signal.addEventListener('abort', offline)
        return () => life.signal.removeEventListener('abort', offline)
      }, reconnect() {} }, {
        close() {}, patch(ids, patch) {
          if (!ids.has(saved.id)) return
          saved = { ...saved, ...patch }
          pool.reconcile([saved])
        }, status() {}, saved: async () => {},
      }, f.api)
      t.after(() => pool.dispose())
      let saved: TabRecord = { kind: 'oa:chat', id: 'first-tab' }
      pool.reconcile([saved])
      await flush()
      const original = pool.model(saved)!
      original.commands.composer.setText('待回执')
      const delivery = original.commands.composer.send()
      await flush()
      assert.equal(attempts.length, 1)
      original.commands.composer.setText('新文字')
      const closed = structuredClone(saved)
      pool.reconcile([])
      const undo = () => { saved = closed; pool.reconcile([saved]) }
      if (timing === 'after') undo()
      if (outcome === 'disconnect') life.abort()
      if (outcome === 'failure') pending.reject(new Error('refused'))
      else pending.resolve(agent)
      await delivery
      await flush()
      if (timing === 'before') undo()
      await flush()
      const restored = pool.model(saved)!
      if (outcome === 'disconnect' && restored.getSnapshot().session.connection === 'oa:offline') await restored.connect(f.api)
      await flush()
      t.mock.timers.tick(2000)
      assert.equal(attempts.length, 1)
      assert.deepEqual(waiting(restored.getSnapshot()), outcome === 'success' ? [] : ['待回执'])
      assert.equal(restored.getSnapshot().composer.text, '新文字')
      if (outcome !== 'success') {
        assert.deepEqual(pool.unfinished(saved), ['待回执 · 没保存'])
        await restored.commands.composer.retryInitial()
        assert.deepEqual(attempts, [attempts[0], attempts[0]])
      }
      assert.equal(restored.getSnapshot().composer.text, '新文字')
      assert.deepEqual(restored.getSnapshot().session.target, target)
      assert.deepEqual(saved.target, target)
      assert.equal(f.feeds.length, 1)
      assert.equal(f.sends.length, 0)
    })
  }
}

test('a reopened first delivery with no local receiver retries only on request using the original intent', async (t) => {
  const f = fixture()
  const pool = sessions(idle, { close() {}, patch() {}, status() {}, saved: async () => {} })
  t.after(() => pool.dispose())
  const tab = { id: 'opening', kind: 'oa:chat' as const,
    state: { 'message:one': { text: '原始内容', attachments: [], step: 'sent' }, provider: 'codex' } }
  pool.reconcile([tab])
  const model = pool.model(tab)!
  await model.connect(f.api)
  assert.equal(model.getSnapshot().composer.sending, false)
  assert.deepEqual(waiting(model.getSnapshot()), ['原始内容'])
  assert.deepEqual(pool.unfinished(tab), ['原始内容 · 没保存'])
  assert.equal(f.creates.length, 0)
  model.commands.composer.setText('保留')
  await Promise.all([model.commands.composer.retryInitial(), model.commands.composer.retryInitial()])
  assert.equal(f.creates.length, 1)
  assert.equal(f.creates[0]?.clientMessageId, 'opening:initial-message')
  assert.equal(f.creates[0]?.initialPrompt, '原始内容')
  assert.equal(model.getSnapshot().composer.text, '保留')
})

for (const winner of [0, 1]) {
  test(`two windows creating the same agent keep one subscription each when window ${winner} receives the reply first`, async (t) => {
    const attempts: unknown[] = []
    function open() {
      const reply = Promise.withResolvers<typeof agent>()
      const f = fixture({ [methods.create]: async (input) => { attempts.push(input); return reply.promise } })
      const tab: TabRecord = { kind: 'oa:chat', id: 'draft', state: { input: { id: 'x', text: '同一句' }, provider: 'codex' } }
      let current = tab
      const pool = sessions(idle, {
        close() {}, patch(_, patch) { current = { ...current, ...patch }; pool.reconcile([current]) }, status() {}, saved: async () => {},
      })
      t.after(() => pool.dispose())
      pool.reconcile([tab])
      const model = pool.model(tab)!
      return { pool, model, reply, f, tab: () => current }
    }
    const windows = [open(), open()]
    const first = windows[winner]!
    const second = windows[1 - winner]!
    await Promise.all(windows.map(({ model, f }) => model.connect(f.api)))
    const both = windows.map(({ model }) => model.commands.composer.send())
    await flush()
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[0], attempts[1])
    first.reply.resolve(agent)
    await both[winner]
    const remote = structuredClone(first.tab())
    assert.deepEqual(remote.target, target)
    second.pool.reconcile([remote])
    await flush()
    assert.equal(second.f.feeds.length, 1)
    second.reply.resolve(agent)
    await Promise.all(both)
    await flush()
    for (const { pool, model, f } of windows) {
      assert.equal(pool.model(remote), model)
      assert.deepEqual(model.getSnapshot().session.target, target)
      assert.equal(model.getSnapshot().composer.sending, false)
      assert.equal(f.feeds.length, 1)
      assert.equal(f.feeds[0]?.releases, 0)
      assert.equal(f.sends.length, 0)
      pool.reconcile([])
      await flush()
      assert.deepEqual(f.feeds.map(feed => feed.releases), [1])
    }
    assert.equal(attempts.length, 2)
  })
}

test('undoing a second view after sending clears its stale draft even when only that view is reloaded', async (t) => {
  const first = { ...a, target, reading: { row: 'e/8', offset: 2 } }
  const second = { ...b, target, reading: { row: 'e/9', offset: 1 } }
  let records: TabRecord[] = [first, second]
  function open() {
    const pool = sessions(idle, {
      close() {}, patch(ids, patch) {
        records = records.map(tab => ids.has(tab.id) ? { ...tab, ...patch } : tab)
        pool.reconcile(records)
      }, status() {}, saved: async () => {},
    })
    t.after(() => pool.dispose())
    pool.reconcile(records)
    return pool
  }
  const f = fixture()
  const pool = open()
  const model = pool.model(first)!
  await model.connect(f.api)
  model.commands.composer.setText('只发送一次')
  const closed = records.pop()!
  assert.deepEqual(closed.state, { input: { id: model.getSnapshot().composer.inputId, text: '只发送一次' } })
  pool.reconcile(records)
  await model.commands.composer.send()
  assert.equal(f.sends.length, 1)
  assert.equal(f.sends[0]?.[1], '只发送一次')
  records.push(closed)
  pool.reconcile(records)
  assert.equal(pool.model(second), model)
  assert.equal(records[1]?.state, undefined)
  assert.deepEqual(records[1]?.reading, second.reading)
  records.shift()
  pool.reconcile(records)
  pool.dispose()
  records = JSON.parse(JSON.stringify(records))
  const restored = open().model(second)!
  await restored.connect(f.api)
  assert.equal(restored.getSnapshot().composer.text, '')
  await restored.commands.composer.send()
  assert.equal(f.sends.length, 1)
})

test('创建时页签取首句第一行和执行状态，收到对话后跟随原生标题', async (t) => {
  const gate = Promise.withResolvers<typeof agent>()
  const f = fixture({ [methods.create]: () => gate.promise })
  const labels: string[][] = []
  const pool = sessions(idle, {
    close() {}, patch() {}, async saved() {},
    status(_, title, status) { labels.push([title, status]) },
  }, f.api)
  t.after(() => pool.dispose())
  const blank = { id: 'blank', kind: 'oa:chat' as const }
  pool.reconcile([blank])
  const model = pool.model(blank)!
  await model.connect(f.api)
  model.commands.composer.setText('  目录     结构\n先看这一层  ')
  const first = model.commands.composer.send()
  assert.deepEqual(labels.at(-1), ['目录 结构', '执行中'])
  assert.deepEqual(pool.unfinished(blank), ['目录 结构 · 进程在跑'])
  gate.resolve({ ...agent, title: '项目目录', status: 'running' })
  await first
  assert.deepEqual(labels.at(-1), ['项目目录', '执行中'])
  assert.ok(!labels.some(([, status]) => status === '正在开'))
})
