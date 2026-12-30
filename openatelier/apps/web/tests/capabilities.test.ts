import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  attachmentField, capabilities as table, draftFields, methods, type BackendHandlers, type Edit, type LayoutRecord,
  type OpenTabs, type Source,
} from '@openatelier/contracts-backend'
import { openDataRoot } from '@openatelier/backend-core-configuration'
import { capabilities } from '../src/capabilities.ts'

test('domains observe committed tabs without a conversation service, and corruption means unknown', async t => {
  const dataRoot = realpathSync(mkdtempSync('/tmp/oa-canvas-domains-'))
  t.after(() => rmSync(dataRoot, { recursive: true }))
  process.env.OA_DATA_ROOT = dataRoot
  openDataRoot()
  const unused = (): never => assert.fail('No conversation service needed')
  const defaults = Object.fromEntries(Object.keys(table).map(id =>
    [id, () => { throw new Error(`Unexpected backend call: ${id}`) }] as const,
  )) as Record<keyof BackendHandlers, () => never>
  const bridge = { dataRoot, close: unused, interrupted: unused, backend: () => defaults, files: unused }
  function start() {
    const sources: Source<OpenTabs<LayoutRecord> | null>[] = []
    const assembled = capabilities(bridge, undefined, [({ layout }) => {
      const tabs = layout.openTabs()
      sources.push(tabs)
      return { bindings: [{ kind: 'feed', api: {
        id: 'oa:sample.tabs', type: 'subscribe', permission: 'oa:agents.read', summary: 'test',
        input: { type: 'object' }, output: { type: 'integer' },
      }, handle: () => ({ getSnapshot: () => tabs.getSnapshot()?.revision ?? -1, subscribe: tabs.subscribe }) }] }
    }])
    assert.deepEqual(assembled.capabilities.map(row => row.api.id), ['oa:sample.tabs'])
    const source = sources[0]!
    return { backend: assembled.backend(new AbortController().signal), source }
  }
  const { backend, source } = start()
  assert.deepEqual(source.getSnapshot(), { revision: 0, tabs: [] })
  const feed = backend[methods.readLayout]()
  const { hostId, records } = feed.getSnapshot()
  const canvasId = records.find(row => row.type === 'canvas')!.id
  await backend[methods.editLayout]({ pageId: 'p', sequence: 1, baseRevision: 0, edits: [
    { id: 'c', add: { type: 'card', canvasId, rect: { x: 0, y: 0, w: 800, h: 600 } } },
    { id: 'a', add: { type: 'tab', cardId: 'c', order: 0, hostId, kind: 'oa:terminal' } },
  ] })
  assert.deepEqual(source.getSnapshot()?.tabs.map(tab => tab.id), ['a'])
  assert.deepEqual(start().source.getSnapshot(), source.getSnapshot())
  writeFileSync(dataRoot + '/layout/canvas.json', '{')
  assert.throws(backend[methods.readLayout])
  assert.equal(source.getSnapshot(), null)
  const reopened = start()
  assert.equal(reopened.source.getSnapshot(), null)
  assert.throws(reopened.backend[methods.readLayout], { code: 'oa:error.invalid' })
})

test('the backend finds the image of a draft by tab and attachment, also after its card was closed and brought back', async t => {
  const dataRoot = realpathSync(mkdtempSync('/tmp/oa-draft-image-'))
  t.after(() => rmSync(dataRoot, { recursive: true }))
  process.env.OA_DATA_ROOT = dataRoot
  openDataRoot()
  const unused = (): never => assert.fail('No conversation service needed')
  const files = { upload: unused, read: unused }
  const assembled = capabilities({ dataRoot, close: unused, interrupted: unused, backend: () => ({}) as never, files: () => files }, undefined, [])
  t.after(assembled.close)
  const owner = new AbortController().signal
  const backend = assembled.backend(owner)
  const { hostId, records } = backend[methods.readLayout]().getSnapshot()
  const canvasId = records.find(row => row.type === 'canvas')!.id
  const folder = dataRoot + '/paseo/uploads'
  mkdirSync(folder, { recursive: true })
  const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const image = (id: string) => {
    writeFileSync(folder + '/' + id, bytes)
    return { type: 'uploaded_file', id, path: folder + '/' + id, role: 'image', mimeType: 'image/png', size: 16, fileName: 'a.png' }
  }
  const tab = (id: string, attachment: string, fields = {}) => ({ id, add: {
    type: 'tab' as const, cardId: 'card', order: 0, hostId, kind: 'oa:chat' as const, state: draftFields({ id: 'now', text: '' }, [image(attachment)]), ...fields } })
  let sequence = 0
  const edit = (...edits: Edit[]) => backend[methods.editLayout]({ pageId: 'p', sequence: ++sequence, baseRevision: 0, edits })
  await edit({ id: 'card', add: { type: 'card', canvasId, rect: { x: 0, y: 0, w: 800, h: 600 } } },
    tab('one', 'first'), tab('two', 'second'), tab('far', 'third', { hostId: 'another' }), tab('shell', 'fourth', { kind: 'oa:terminal' }))
  const read = (tabId: string, id: string) => assembled.files(owner).readDraft(tabId, id)
  const isRead = async () => assert.deepEqual(Buffer.from((await read('one', 'first')).bytes), bytes)
  await isRead()
  const refused = { code: 'oa:error.forbidden' }
  for (const [tabId, id] of [['one', 'second'], ['two', 'first'], ['far', 'third'], ['shell', 'fourth'], ['none', 'first'], ['card', 'first']] as const) {
    await assert.rejects(read(tabId, id), refused, tabId + ' ' + id)
  }
  await edit({ id: 'card', set: { closedAt: 1 } })
  // An undo shows the draft before its record is saved.
  await isRead()
  await edit({ id: 'card', set: { closedAt: null } })
  await isRead()
  await edit({ id: 'one', set: { state: { drop: [attachmentField('now', 'first')] } } })
  await assert.rejects(read('one', 'first'), refused)
})
