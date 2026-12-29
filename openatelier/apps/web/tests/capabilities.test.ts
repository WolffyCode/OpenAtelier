import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { methods, type OpenTabs, type Source } from '@openatelier/contracts-backend'
import { parseLayout } from '@openatelier/frontend-shell'
import { capabilities } from '../src/capabilities.ts'

test('domains observe the same saved tabs as the page and never treat unreadable layouts as empty', async t => {
  const dataRoot = realpathSync(mkdtempSync('/tmp/oa-domains-'))
  t.after(() => rmSync(dataRoot, { recursive: true }))
  const unused = (): never => assert.fail('No conversation service needed')
  const bridge = {
    dataRoot, close: unused,
    backend: {
      [methods.bootstrap]: unused, [methods.providers]: unused, [methods.list]: unused,
      [methods.history]: unused, [methods.get]: unused, [methods.create]: unused,
      [methods.send]: unused, [methods.cancel]: unused, [methods.watch]: unused, [methods.fetch]: unused, [methods.respond]: unused,
    },
  }
  function start() {
    const sources: Source<OpenTabs | null>[] = []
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
    return { backend: assembled.backend, source }
  }
  const { backend, source } = start()
  assert.deepEqual(source.getSnapshot(), { revision: 0, tabs: [] })
  const board = (id: string, hidden: boolean) => ({ hidden, canvas: {
    id, name: id, color: 'purple', mode: 'free', camera: { x: 0, y: 0, zoom: 1 }, closed: [],
    cards: [{ id: id + '-card', x: 0, y: 0, w: 800, h: 600, z: 1, selected: id + '-tab',
      tabs: [{ id: id + '-tab', kind: 'oa:sample', state: 'STATE' }] }],
  } })
  const doc = { version: 1, primary: 'a', selected: 'a', deleted: [], boards: [board('a', false), board('b', true)] }
  const layout = JSON.stringify(doc)
  const first = await backend[methods.saveLayout]({ revision: 0, layout })
  assert.equal(parseLayout(first).boards.length, 2)
  assert.deepEqual(source.getSnapshot()?.tabs.map(tab => tab.id), ['a-tab', 'b-tab'])
  assert.deepEqual(start().source.getSnapshot(), source.getSnapshot())
  let revision = first.revision
  for (const text of [
    JSON.stringify({ ...doc, boards: [] }), JSON.stringify({ ...doc, selected: 'missing' }),
    layout.replace('"id":"a-tab"', '"id":"a-card"'), layout.replace('"id":"a-tab"', '"id":"b"'),
    layout.replace('"id":"a-tab"', '"id":1'), layout.replace('oa:sample', 'bad'), layout.replace('"cards"', '"missing"'),
    layout.replace('"STATE"', '1e400'), layout.replace('"STATE"', '['.repeat(20_000) + '0' + ']'.repeat(20_000)),
  ]) {
    const saved = await backend[methods.saveLayout]({ revision: revision++, layout: text })
    assert.throws(() => parseLayout(saved), { code: 'oa:error.invalid' })
    assert.equal(source.getSnapshot(), null)
    const reopened = start()
    assert.deepEqual(await reopened.backend[methods.loadLayout](), saved)
    assert.equal(reopened.source.getSnapshot(), null)
  }
})
