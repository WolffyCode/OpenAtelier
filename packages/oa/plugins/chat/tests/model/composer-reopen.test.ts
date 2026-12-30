import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TabRecord } from '@openatelier/contracts-backend'
import { Sessions } from '../../src/client/plugin/sessions.ts'
import { fixture, target } from './fixtures.ts'

test('发送窗口退出后，另一窗口续发、关闭、重开，仍能取回旧句且不自动补发', async (t) => {
  const f = fixture()
  let tab: TabRecord = { id: 'existing', kind: 'oa:chat', target, hostId: 'local' }
  function open() {
    const pool = new Sessions({
      api: f.api,
      connection: { online: false, subscribe: () => () => {}, reconnect() {} },
      events: { close() {}, patch(_ids, patch) { tab = { ...tab, ...patch } }, status() {}, async saved() {} },
    })
    t.after(() => pool.dispose())
    pool.reconcile([tab])
    return pool
  }
  const original = open()
  const first = original.model(tab)!
  await first.connect(f.api)
  tab = { ...tab, state: { 'message:one': { text: '原文', attachments: [], step: 'sent' } } }
  original.reconcile([tab])
  first.commands.composer.setText('继续写')
  await first.commands.composer.send()
  assert.deepEqual(tab.state, { 'message:one': { text: '原文', attachments: [], step: 'sent' } })
  original.reconcile([])
  const reopened = open().model(tab)!
  await reopened.connect(f.api)
  reopened.commands.composer.setText('新稿')
  reopened.commands.composer.restoreUnsent()
  const { input, ...rest }: NonNullable<TabRecord['state']> = tab.state!
  assert.deepEqual(input, { id: reopened.getSnapshot().composer.inputId, text: '原文' })
  assert.deepEqual(Object.values(rest), [{ text: '新稿', attachments: [], step: 'unsent' }])
  assert.deepEqual(f.sends.map(args => args[1]), ['继续写'])
})
