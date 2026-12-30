import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPreferences, parsePreferencesFeed, type PreferenceEdit, type Preferences } from '../src/index.ts'

const base: Preferences = {
  provider: 'claude', recentDirectories: ['/a', '/b'],
  providerPreferences: {
    claude: { model: 'opus', mode: 'plan', thinkingByModel: { opus: 'high' }, options: { fast: true, tier: 'x' } }, codex: { model: 'gpt' },
  },
}

test('one choice changes only what it names, and its provider becomes the last one used', () => {
  const known = base.providerPreferences!
  const cases: [PreferenceEdit, Preferences][] = [
    [{ provider: 'codex', updates: {} }, { ...base, provider: 'codex' }],
    [{ provider: 'claude', updates: { model: 'sonnet', thinkingByModel: { sonnet: 'low' } } }, { ...base, providerPreferences: {
      ...known, claude: { ...known.claude, model: 'sonnet', thinkingByModel: { opus: 'high', sonnet: 'low' } } } }],
    [{ provider: 'claude', updates: { mode: null, options: { fast: null, plan_mode: false } } }, { ...base, providerPreferences: {
      ...known, claude: { model: 'opus', thinkingByModel: { opus: 'high' }, options: { tier: 'x', plan_mode: false } } } }],
    [{ provider: 'new', updates: { mode: 'auto' } }, { ...base, provider: 'new', providerPreferences: { ...known, new: { mode: 'auto' } } }],
    [{ directory: '/b' }, { ...base, recentDirectories: ['/b', '/a'] }],
  ]
  const before = structuredClone(base)
  for (const [edit, expected] of cases) assert.deepEqual(applyPreferences(base, [edit]), expected)
  assert.deepEqual(base, before)
  assert.deepEqual(applyPreferences({}, [{ directory: '/a' }]), { recentDirectories: ['/a'] })
})

test('choices of two windows survive in either order, and ten folders are remembered', () => {
  const model: PreferenceEdit = { provider: 'claude', updates: { model: 'sonnet' } }
  const mode: PreferenceEdit = { provider: 'claude', updates: { mode: 'default' } }
  const both = applyPreferences(applyPreferences(base, [model]), [mode])
  assert.deepEqual(applyPreferences(applyPreferences(base, [mode]), [model]), both)
  assert.deepEqual([both.providerPreferences!.claude!.model, both.providerPreferences!.claude!.mode], ['sonnet', 'default'])
  const edits = Array.from({ length: 12 }, (_, i): PreferenceEdit => ({ directory: '/' + i }))
  assert.deepEqual(applyPreferences({}, edits).recentDirectories, Array.from({ length: 10 }, (_, i) => '/' + (11 - i)))
})

test('unknown fields, relative folders and values outside JSON are refused', () => {
  for (const records of [
    { theme: 'dark' }, { provider: 1 }, { recentDirectories: ['a'] }, { recentDirectories: ['/a\0'] },
    { providerPreferences: { claude: { featureValues: {} } } }, { providerPreferences: { claude: { options: { a: undefined } } } },
  ]) assert.throws(() => parsePreferencesFeed({ revision: 0, records }), { code: 'oa:error.invalid' })
  assert.deepEqual(parsePreferencesFeed({ revision: 3, records: base }), { revision: 3, records: base })
})
