import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPluginHost } from '@openatelier/frontend-plugin-kernel'
import { Shortcuts } from '@openatelier/frontend-ui-base'
import { contributedCommands } from '../src/extensions.ts'
import { manifest, sample } from './sample.ts'

test('the shipped plugin path opens a grid, registers a shortcut and owns warnings without a mounted view', () => {
  const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect() {} }, [sample])
  const opened: string[] = []
  host.attach({
    current: () => undefined, notify: assert.fail, dialog: assert.fail, layer: assert.fail,
    close() {}, patch() {}, async saved() {}, status() {},
    open(request, destination) {
      assert.equal(request.kind, manifest.id)
      const id = destination ?? 'shortcut'
      opened.push(id)
      return id
    },
  }, assert.fail)
  host.prepare({ revision: 1, apis: [], preferences: {}, plugins: [
    { kind: 'official', state: 'active', enabled: true, priority: 0, manifest },
  ] })
  const tile = host.tiles()[0]!
  assert.equal(tile.kind, manifest.id)
  tile.activate!({ id: 'grid', kind: 'oa:grid' })
  const registry = new Shortcuts(true)
  const commands = contributedCommands(host, registry, () => undefined)
  commands.sync()
  assert.deepEqual(commands.current().map(item => item.id), ['oa:sample.key'])
  commands.current()[0]!.run()
  assert.deepEqual(opened, ['grid', 'shortcut'])
  const tabs = opened.map(id => ({ id, kind: tile.kind }))
  host.reconcile(tabs)
  assert.deepEqual(tabs.flatMap(host.unfinished), ['计数未结束：grid', '计数未结束：shortcut'])
  host.reconcile([])
  assert.deepEqual(tabs.flatMap(host.unfinished), [])
  commands.clear()
  host.dispose()
})
