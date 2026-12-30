import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { methods, type PreferenceEdit } from '@openatelier/contracts-backend'
import { openPreferences } from '../src/index.ts'

test('two windows share one file with the terminal folders, a replay counts once, and a restart keeps all of it', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-choices-'))
  t.after(() => rmSync(root, { recursive: true }))
  const file = join(root, 'preferences.json')
  const { backend, openedTerminal, directories } = openPreferences(root)
  const source = backend[methods.readPreferences]()
  const seen: number[] = []
  const stop = source.subscribe(() => seen.push(source.getSnapshot().revision), assert.fail)
  assert.deepEqual(source.getSnapshot(), { revision: 0, records: {} })
  assert.equal(existsSync(file), false)
  const work = join(root, 'work')
  mkdirSync(work)
  openedTerminal(work)
  const edit = (pageId: string, edits: PreferenceEdit[], sequence = 1) =>
    backend[methods.editPreferences]({ pageId, sequence, baseRevision: 0, edits })
  await edit('a', [{ provider: 'claude', updates: { model: 'opus' } }])
  const second = await edit('b', [{ provider: 'claude', updates: { mode: 'plan' } }, { directory: work }])
  assert.deepEqual(await edit('b', [{ provider: 'claude', updates: { mode: 'default' } }]), second)
  const records = { provider: 'claude', providerPreferences: { claude: { model: 'opus', mode: 'plan' } }, recentDirectories: [work] }
  assert.deepEqual(source.getSnapshot(), { revision: 3, records })
  assert.deepEqual(directories.getSnapshot().paths, [work])
  assert.deepEqual([...new Set(seen)], [0, 1, 2, 3])
  stop()
  const saved = readFileSync(file, 'utf8')
  const restarted = openPreferences(root)
  assert.deepEqual(restarted.backend[methods.readPreferences]().getSnapshot(), { revision: 3, records })
  assert.deepEqual(restarted.directories.getSnapshot().paths, [work])
  await assert.rejects(edit('c', [{ directory: 'relative' }]), { code: 'oa:error.invalid' })
  assert.equal(readFileSync(file, 'utf8'), saved)
})

test('a choice leaves the terminal folders alone, and opening a terminal leaves the choices alone', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-choices-'))
  t.after(() => rmSync(root, { recursive: true }))
  const { backend, openedTerminal, directories } = openPreferences(root)
  const source = backend[methods.readPreferences]()
  const [first, second] = ['one', 'two'].map(name => join(root, name)) as [string, string]
  for (const path of [first, second]) mkdirSync(path)
  openedTerminal(first)
  await backend[methods.editPreferences]({
    pageId: 'a', sequence: 1, baseRevision: 0, edits: [{ provider: 'claude', updates: { model: 'opus' } }, { directory: '/work' }],
  })
  assert.deepEqual(directories.getSnapshot().paths, [first])
  const chosen = { provider: 'claude', providerPreferences: { claude: { model: 'opus' } }, recentDirectories: ['/work'] }
  openedTerminal(second)
  assert.deepEqual(source.getSnapshot().records, chosen)
  assert.deepEqual(directories.getSnapshot().paths, [second, first])
})
