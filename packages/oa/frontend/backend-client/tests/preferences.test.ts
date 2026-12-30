import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPreferences, methods, PluginFeed, type PreferenceBatch, type PreferencesFeed } from '@openatelier/contracts-backend'
import { PreferenceRecords } from '../src/preferences.ts'

test('a choice shows at once, goes out as one batch and joins what another window chose meanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const feed = new PluginFeed<PreferencesFeed>(() => {})
  const batches: PreferenceBatch[] = []
  const shown: PreferencesFeed[] = []
  const page = new PreferenceRecords(value => shown.push(value), error => assert.fail(String(error)))
  feed.push({ revision: 4, records: { provider: 'codex' } })
  await page.resume({
    [methods.readPreferences]: () => feed,
    async [methods.editPreferences](batch) { batches.push(batch); return { revision: 6 } },
  })
  page.edit([{ provider: 'claude', updates: { model: 'opus' } }])
  page.edit([{ provider: 'claude', updates: { mode: 'plan' } }])
  const mine = { provider: 'claude', providerPreferences: { claude: { model: 'opus', mode: 'plan' } } }
  assert.deepEqual(shown.at(-1), { revision: 4, records: mine })
  t.mock.timers.tick(100)
  await settle()
  assert.equal(batches.length, 1)
  assert.deepEqual(batches[0]!.edits.length, 2)
  assert.deepEqual([batches[0]!.sequence, batches[0]!.baseRevision], [1, 4])
  const other = { provider: 'codex', recentDirectories: ['/other'] }
  feed.push({ revision: 5, records: other })
  await settle()
  assert.deepEqual(shown.at(-1)!.records, { ...mine, recentDirectories: ['/other'] })
  feed.push({ revision: 6, records: applyPreferences(other, batches[0]!.edits) })
  await settle()
  assert.deepEqual(shown.at(-1), { revision: 6, records: { ...mine, recentDirectories: ['/other'] } })
  assert.equal(page.dirty, false)
  page.suspend()
})
