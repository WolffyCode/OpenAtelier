import assert from 'node:assert/strict'
import { test } from 'node:test'
import { points, type Contribution, type PluginRecord } from '@openatelier/contracts-plugin'
import type { Registered } from '@openatelier/frontend-plugin-kernel'
import { settingsRows } from '../../src/client/model/rows.ts'
import { settingsCoreManifest } from '../../src/manifest.ts'

type Kind = PluginRecord['kind']

function record(kind: Kind, id: string, page: Partial<Contribution> = {}, priority = 0): PluginRecord {
  return {
    kind, priority, state: 'active', enabled: true,
    manifest: { id, name: id, version: '1.0.0', permissions: [], apis: [], icon: { glyph: 'general/edit', color: 'lime' },
      contributes: [{ kind: 'settings', id: id + '.page', point: points.settings, ...page }] },
  }
}
function registered(value: PluginRecord): Registered {
  const contribution = value.manifest.contributes.find(item => item.point === points.settings)!
  return { owner: value.manifest.id, contribution, signal: new AbortController().signal, plugin: { record: value } }
}
const core: PluginRecord = { kind: 'public', priority: 0, state: 'active', enabled: true, manifest: settingsCoreManifest }
const ids = (items: PluginRecord[], broken: PluginRecord[] = []) => settingsRows(items.map(registered), broken).map(row => row.id)

test('the system comes first in the order its pages ask for, then the components with the pages of the user', () => {
  const canvas = record('public', 'oa:canvas', { group: 'system', order: 20 })
  const manager = record('official', 'oa:manager', { group: 'system', order: 50 })
  const late = record('user', 'oa:user.zebra', { order: 9999 })
  const early = record('user', 'oa:user.ant')
  const preferred = record('user', 'oa:user.moth', {}, 10_000)
  const order = ['oa:canvas.page', 'oa:manager.page', 'oa:app.about', 'oa:user.moth.page', 'oa:user.ant.page', 'oa:user.zebra.page']
  assert.deepEqual(ids([core, early, manager, late, preferred, canvas]), order)
  assert.deepEqual(ids([preferred, canvas, late, core, manager, early]), order)
})

test('equal pages keep one order whatever order they registered in', () => {
  const pages = ['oa:user.b', 'oa:user.a', 'oa:user.c'].map(id => record('user', id))
  assert.deepEqual(ids(pages), ['oa:user.a.page', 'oa:user.b.page', 'oa:user.c.page'])
  assert.deepEqual(ids(pages.reverse()), ['oa:user.a.page', 'oa:user.b.page', 'oa:user.c.page'])
})

test('a page keeps its row where it can be repaired', () => {
  const manager = record('official', 'oa:manager', { group: 'system' })
  const notes = record('user', 'oa:user.notes')
  assert.deepEqual(ids([core], [manager, notes]), ['oa:manager.page', 'oa:app.about', 'oa:user.notes.page'])
})

test('a row says what the manifest says, and only a page of the user is coloured', () => {
  const page: Partial<Contribution> = { label: '便签', rows: [{ anchor: 'size', words: ['字号'] }], opensFirstChild: true,
    pages: [{ id: 'oa:user.notes.page.look', label: '外观', isTab: true }] }
  const [notes, chat] = [record('user', 'oa:user.notes', page), record('official', 'oa:chat')]
    .map(item => settingsRows([registered(item)], [])[0]!)
  assert.deepEqual(notes, {
    id: 'oa:user.notes.page', owner: 'oa:user.notes', glyph: 'general/edit', color: 'lime', group: 'components', ...page,
  })
  assert.deepEqual(chat, {
    id: 'oa:chat.page', owner: 'oa:chat', label: 'oa:chat', glyph: 'general/edit', group: 'components', opensFirstChild: false, pages: [], rows: [],
  })
})
