import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { restoreAttachments } from '../../src/client/model/draft.ts'
import { Sessions } from '../../src/client/plugin/sessions.ts'
import { draftFields, draftInput, methods, type ProviderSnapshot } from '@openatelier/contracts-backend'
import { fixture, flush, providers, target } from '../model/fixtures.ts'

const picture = { type: 'uploaded_file', id: 'u', fileName: '中.png', path: '/uploads/u', mimeType: 'image/png', size: 23, role: 'image' } as const
const file = { type: 'uploaded_file', id: 'f', fileName: 'a', path: '/uploads/f', mimeType: 'text/plain', size: 3 } as const
const selection = { source: { kind: 'directory', path: '/elsewhere' }, provider: 'codex', model: null,
  modeId: 'ask', thinkingOptionId: 'high', providerOptions: { plan_mode: false } }

function windowFor(tab: TabRecord) {
  const writes: TabRecord[] = []
  const f = fixture()
  const pool = new Sessions({
    api: f.api, connection: { online: false, subscribe: () => () => {}, reconnect: assert.fail },
    events: { close() {}, status() {}, saved: async () => {}, patch(_, patch) { writes.push({ ...tab, ...patch }) } },
  })
  pool.reconcile([tab])
  return { pool, writes, model: pool.model(tab)!, f }
}

test('草稿跨窗和重开保留目录、明确清空的型号及各自的附件，远端不认领在途调用', async (t) => {
  const unsent = { text: '失败稿', attachments: [file], step: 'unsent' }
  const sent = { text: '待确认', attachments: [picture], step: 'sent' }
  const state = { ...selection, ...draftFields({ id: 'editor', text: '新稿' }, [{ ...file, position: 0 }, { ...picture, position: 1 }]),
    'message:a': unsent, 'message:b': sent, failure: { name: 'Lost', code: 'lost' } }
  const tab = { id: 't', hostId: 'h', kind: 'oa:chat' } as const
  const a = windowFor({ ...tab, state })
  const b = windowFor(tab)
  t.after(() => { a.pool.dispose(); b.pool.dispose() })
  a.model.commands.composer.setText('改了')
  assert.deepEqual(a.writes[0]?.state, { ...state, input: { id: 'editor', text: '改了' } })
  b.pool.reconcile([structuredClone(a.writes[0]!)])
  const reopened = windowFor(structuredClone(a.writes[0]!))
  t.after(() => reopened.pool.dispose())
  for (const item of [b, reopened]) {
    await item.model.connect(item.f.api)
    const { choices, composer } = item.model.getSnapshot()
    assert.deepEqual(choices.draft, selection)
    assert.deepEqual(composer.attachments.map(slot => slot.attachment), [file, picture])
    assert.equal(composer.sending, false)
    assert.deepEqual(composer.kept, [{ id: 'a', ...unsent }, { id: 'b', ...sent }])
    assert.equal(item.f.creates.length + item.f.sends.length, 0)
    assert.deepEqual(item.writes, [])
  }
})

test('已建会话丢掉新卡选择，存档不收字节、上传中状态、错误原话或任意附带字段', (t) => {
  const a = windowFor({ id: 't', kind: 'oa:chat', hostId: 'h', target, state: {
    ...selection, ...draftFields({ id: 'editor', text: '' }, [
      { ...picture, bytes: [99], progress: 0.7 }, { localId: 'bad', upload: 'failed' }]),
    failure: { name: 'Error', message: 'private' }, sending: true,
  } })
  t.after(() => a.pool.dispose())
  a.model.commands.composer.setText('改了')
  assert.deepEqual(a.writes[0]?.state, { ...draftFields({ id: 'editor', text: '改了' }, [{ ...picture, position: 0 }]), failure: { name: 'Error' } })
  assert.deepEqual(a.model.getSnapshot().choices.draft, {})
})

test('远端单改模式、移除型号、换成不放项目均不回写，随后编辑仍保留', (t) => {
  const tab = { id: 't', hostId: 'h', kind: 'oa:chat' as const, state: selection }
  const a = windowFor(tab)
  t.after(() => a.pool.dispose())
  const next = { provider: 'codex', source: { kind: 'managed_directory' }, modeId: 'plan', thinkingOptionId: null }
  a.pool.reconcile([{ ...tab, state: next }])
  assert.equal(a.writes.length, 0)
  assert.deepEqual(a.model.getSnapshot().choices.draft, next)
  a.model.commands.composer.setText('hi')
  assert.deepEqual(a.writes[0]?.state, { input: { id: a.model.getSnapshot().composer.inputId, text: 'hi' }, ...next })
})

test('别的窗口改了字或附件，本窗正在传的和没传上的都留着，传好的以存档为准', () => {
  const uploading = { localId: 'a', position: 1, fileName: 'a.txt', attachment: null, upload: 'uploading', progress: 0.4 } as const
  const failed = { localId: 'b', position: 2, fileName: 'b.txt', attachment: null, upload: 'failed', error: { name: 'Error', message: '断了' } } as const
  const ready = { localId: 'f', position: 0, attachment: file, upload: 'ready' } as const
  assert.deepEqual(restoreAttachments({ text: '别处改的', attachments: [picture] }, [ready, uploading, failed]),
    [{ localId: 'u', position: 0, attachment: picture, upload: 'ready' }, uploading, failed])
  assert.deepEqual(restoreAttachments({ text: '别处清空' }, [ready, uploading]), [uploading])
})

test('换提供方时上一家的型号、模式、强度和选项不留在草稿、存档、首句和另一个窗口里', async (t) => {
  const modelOf = (provider: string, id: string) => ({ provider, id, label: id, isDefault: true,
    thinkingOptions: [{ id: id + '-high', label: 'High' }] })
  const entry = (provider: string) => ({ provider, enabled: true, status: 'ready' as const, models: [modelOf(provider, provider + '-model')],
    modes: [{ id: provider + '-ask', label: 'Ask' }], defaultModeId: provider + '-ask' })
  const catalog: ProviderSnapshot = { ...providers, entries: [entry('left'), entry('right')] }
  const source = { kind: 'directory', path: '/elsewhere' }
  const state = { source, provider: 'left', model: 'left-model', modeId: 'left-ask', thinkingOptionId: 'left-model-high',
    providerOptions: { plan_mode: true }, input: { id: 'editor', text: '草稿' } }
  const tab = { id: 't', hostId: 'h', kind: 'oa:chat', state } as const
  const [a, b] = [windowFor(tab), windowFor(tab)]
  t.after(() => { a.pool.dispose(); b.pool.dispose() })
  for (const { model, f } of [a, b]) {
    Object.assign(f.handlers, {
      [methods.providers]: async () => catalog,
      [methods.workspaces]: async () => ({ requestId: 'w', entries: [], emptyProjects: [],
        pageInfo: { nextCursor: null, prevCursor: null, hasMore: false } }),
    })
    await model.connect(f.api)
    await flush()
  }
  assert.equal(a.model.getSnapshot().choices.selection?.model, 'left-model')
  a.model.commands.choices.setProvider('right')
  await flush()
  const saved = a.writes.at(-1)!
  b.pool.reconcile([structuredClone(saved)])
  await flush()
  const reopened = windowFor(structuredClone(saved))
  t.after(() => reopened.pool.dispose())
  for (const { model } of [a, b, reopened]) {
    const { draft, selection, opening } = model.getSnapshot().choices
    assert.equal(draft.provider, 'right')
    assert.deepEqual(draft.source, source)
    assert.doesNotMatch(JSON.stringify([draft, selection, opening]), /left|plan_mode/)
  }
  assert.doesNotMatch(JSON.stringify(saved), /left|plan_mode/)
  assert.equal(draftInput(saved.state)?.text, '草稿')
  assert.deepEqual(a.model.getSnapshot().choices.selection, { provider: 'right', model: 'right-model', modeId: 'right-ask',
    thinkingOptionId: 'right-model-high' })
})

test('打字时把当时显示的整份选择跟文字一次存下，另一个窗口照着显示、不回写', async (t) => {
  const tab = { id: 't', hostId: 'h', kind: 'oa:chat' } as const
  const [a, b] = [windowFor(tab), windowFor(tab)]
  t.after(() => { a.pool.dispose(); b.pool.dispose() })
  await a.model.connect(a.f.api)
  a.model.commands.composer.setText('写了')
  const id = a.model.getSnapshot().composer.inputId
  assert.ok(id)
  const state = { source: { kind: 'directory', path: '/workspace' }, provider: 'codex', providerOptions: {}, input: { id, text: '写了' } }
  assert.deepEqual(a.writes.map(write => write.state), [state])
  a.model.commands.composer.setText('')
  assert.deepEqual(a.writes[1]?.state, { source: state.source, provider: 'codex', providerOptions: {} })
  await b.model.connect(b.f.api)
  b.pool.reconcile([structuredClone(a.writes[0]!)])
  assert.deepEqual(b.model.getSnapshot().choices.selection, a.model.getSnapshot().choices.selection)
  assert.deepEqual(b.writes, [])
})
