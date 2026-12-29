import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canSelectModel, canSelectProvider, findModel, resolveDefaultModel, resolveThinkingOptionId,
  type AgentModelDefinition, type ProviderSnapshotEntry,
} from '../../src/client/model/choices/catalog.ts'
import { resolveAgentForm, selectModel, selectProviderAndModel } from '../../src/client/model/choices/defaults.ts'

const small: AgentModelDefinition = { provider: 'a', id: 'small', label: 'Small' }
const large: AgentModelDefinition = {
  provider: 'a', id: 'large', label: 'Large', aliases: ['old'], isDefault: true,
  thinkingOptions: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }], defaultThinkingOptionId: 'high',
}
const entry: ProviderSnapshotEntry = {
  provider: 'a', enabled: true, status: 'ready', models: [small, large], defaultModeId: 'auto',
  modes: [{ id: 'ask', label: 'Ask' }, { id: 'auto', label: 'Auto' }],
}
const current = { provider: 'a', model: 'large', modeId: 'ask', thinkingOptionId: 'low' }
const preferences = { provider: 'a', providerPreferences: { a: { model: 'old', mode: ' saved ', thinkingByModel: { old: ' low ' } } } }
const entries = [entry]

test('the marked model precedes the first model; an unknown or empty catalog has no default', () => {
  assert.equal(resolveDefaultModel(null), null)
  assert.equal(resolveDefaultModel([]), null)
  assert.equal(resolveDefaultModel([small]), small)
  assert.equal(resolveDefaultModel([small, large]), large)
})

test('thinking uses the requested option, declared replacement reference, default or first option', () => {
  assert.equal(resolveThinkingOptionId(null, 'low'), '')
  assert.equal(resolveThinkingOptionId(small, 'low'), '')
  assert.equal(resolveThinkingOptionId(large, ' low '), 'low')
  assert.equal(resolveThinkingOptionId(large, 'removed'), 'high')
  assert.equal(resolveThinkingOptionId({ ...large, defaultThinkingOptionId: undefined }, 'removed'), 'low')
  const thinkingOptions = [{ id: 'new', label: 'New', metadata: { replacesThinkingOptionId: 'old' } }]
  assert.equal(resolveThinkingOptionId({ ...large, thinkingOptions }, 'old'), 'old')
})

test('first open chooses neither a provider nor a model by position', () => {
  assert.deepEqual(resolveAgentForm({ entries }), { provider: null, model: '', modeId: '', thinkingOptionId: '' })
  assert.deepEqual(resolveAgentForm({ entries, preferences: { provider: 'a' } }), {
    provider: 'a', model: '', modeId: 'auto', thinkingOptionId: '',
  })
  assert.equal(resolveAgentForm({ entries, current }).provider, 'a')
})

test('edited values precede initial values, remembered values and current provider, field by field', () => {
  const initialValues = { provider: 'a', model: ' small ', modeId: ' future ' }
  const input = { entries, preferences, current, initialValues }
  assert.deepEqual(resolveAgentForm(input), { provider: 'a', model: 'small', modeId: 'future', thinkingOptionId: '' })
  assert.deepEqual(resolveAgentForm({ ...input, userModified: { modeId: true, model: true, thinkingOptionId: true } }), current)
  assert.equal(resolveAgentForm({ ...input, initialValues: { provider: 'b' } }).provider, 'b')
  assert.equal(resolveAgentForm({ ...input, current: { provider: 'b' }, initialValues: {} }).provider, 'a')
  assert.deepEqual(resolveAgentForm({ ...input, current: { provider: null }, userModified: { provider: true } }), {
    provider: null, model: '', modeId: '', thinkingOptionId: '',
  })
})

test('model aliases restore saved thinking; canonical preferences and exact model IDs win', () => {
  assert.deepEqual(resolveAgentForm({ entries, preferences }), { ...current, modeId: 'saved' })
  const a = { model: 'old', thinkingByModel: { large: 'high', old: 'low' } }
  assert.equal(resolveAgentForm({ entries, preferences: { provider: 'a', providerPreferences: { a } } }).thinkingOptionId, 'high')
  const exact = { ...small, id: 'old' }
  const result = resolveAgentForm({ entries: [{ ...entry, models: [large, exact] }], preferences })
  assert.equal(result.model, 'old')
  assert.equal(result.thinkingOptionId, '')
})

test('an unavailable remembered model falls back only after a nonempty selectable catalog arrives', () => {
  const saved = { provider: 'a', providerPreferences: { a: { model: 'missing' } } }
  const open = (provider: ProviderSnapshotEntry) => resolveAgentForm({ entries: [provider], preferences: saved })
  assert.equal(open({ ...entry, status: 'loading' }).model, 'missing')
  assert.equal(open({ ...entry, models: [] }).model, 'missing')
  assert.equal(open({ ...entry, models: [small, { ...large, isSelectable: false }] }).model, 'small')
  assert.equal(open(entry).model, 'large')
  assert.equal(open(entry).thinkingOptionId, 'high')
  assert.equal(resolveAgentForm({ entries, preferences, initialValues: { model: 'missing' } }).model, 'missing')
  assert.equal(resolveAgentForm({ entries, current: { ...current, model: 'missing' }, userModified: { model: true } }).model, 'missing')
})

test('default references preserve explicit thinking unless the target model changes', () => {
  const initialValues = { provider: 'a', model: 'default', thinkingOptionId: ' low ' }
  assert.deepEqual(resolveAgentForm({ entries, initialValues }), { ...current, modeId: 'auto' })
  const exact = { ...small, id: 'default' }
  assert.equal(resolveAgentForm({ entries: [{ ...entry, models: [large, exact] }], initialValues }).model, 'default')
  const input = { entries, initialValues: { ...initialValues, model: 'small' }, current, userModified: { model: true } }
  assert.equal(resolveAgentForm(input).thinkingOptionId, 'high')
  assert.equal(resolveAgentForm({ ...input, preferences }).thinkingOptionId, 'low')
})

test('saved or edited intent survives absence, disabling, errors and pending discovery', () => {
  for (const status of ['loading', 'error', 'unavailable'] as const) {
    const catalog = [{ ...entry, status }]
    assert.deepEqual(resolveAgentForm({ entries: catalog, preferences }), { ...current, model: 'old', modeId: 'saved' })
    assert.deepEqual(resolveAgentForm({ entries: catalog, current, userModified: {
      provider: true, modeId: true, model: true, thinkingOptionId: true,
    } }), current)
  }
  assert.deepEqual(resolveAgentForm({ entries: [], preferences }), { ...current, model: 'old', modeId: 'saved' })
  assert.equal(resolveAgentForm({ entries: [{ ...entry, enabled: false }], preferences: { provider: 'a' } }).modeId, '')
})

test('modes retain saved values, then use a valid default or first advertised mode', () => {
  const mode = (changes: Partial<ProviderSnapshotEntry>) => resolveAgentForm({
    entries: [{ ...entry, ...changes }], initialValues: { provider: 'a' },
  }).modeId
  assert.equal(mode({ defaultModeId: 'absent' }), 'ask')
  assert.equal(mode({ modes: [] }), 'auto')
  assert.equal(mode({ modes: [], defaultModeId: null }), '')
  assert.equal(mode({ status: 'loading' }), 'auto')
  assert.equal(mode({ status: 'unavailable' }), '')
  assert.equal(resolveAgentForm({ entries, preferences, initialValues: { modeId: ' ' } }).modeId, 'saved')
})

test('switching providers drops the previous provider’s initial, mode and thinking values', () => {
  const target = { ...entry, provider: 'b', models: [{ ...large, provider: 'b' }] }
  const saved = { mode: 'plan', thinkingByModel: { large: 'high' } }
  const selected = selectProviderAndModel(current, target, 'old', saved)
  assert.deepEqual(selected, { provider: 'b', modeId: 'plan', model: 'large', thinkingOptionId: 'high' })
  assert.deepEqual(resolveAgentForm({
    entries: [entry, target], current: selected, initialValues: current, preferences: { providerPreferences: { b: saved } },
    userModified: { provider: true, model: true },
  }), selected)
  assert.equal(selectProviderAndModel(current, target, '', {})?.modeId, 'auto')
  assert.equal(selectProviderAndModel(current, entry, '', saved)?.modeId, 'ask')
  assert.equal(selectProviderAndModel(current, { ...target, enabled: false }, 'large'), null)
  assert.equal(selectProviderAndModel(current, { ...target, status: 'loading' }, 'large'), null)
})

test('model changes keep thinking only for the same canonical target, otherwise use target preferences or defaults', () => {
  const models = [small, large, { ...large, id: 'other', aliases: [] }]
  assert.deepEqual(selectModel(current, models, 'old'), current)
  assert.deepEqual(selectModel(current, models, ' '), current)
  assert.deepEqual(selectModel(current, models, 'small'), { ...current, model: 'small', thinkingOptionId: '' })
  assert.equal(selectModel(current, models, 'other').thinkingOptionId, 'high')
  assert.equal(selectModel(current, models, 'other', { other: 'low' }).thinkingOptionId, 'low')
  assert.equal(selectModel(current, models, 'other', { other: 'missing' }).thinkingOptionId, 'high')
  assert.equal(selectModel(current, null, 'manual').model, 'manual')
  assert.equal(selectModel(current, [], 'manual').model, '')
})

test('manual provider selection distinguishes an unknown catalog from a confirmed empty one', () => {
  const target = { ...entry, provider: 'b', models: undefined }
  assert.equal(selectProviderAndModel(current, target, 'manual')?.model, 'manual')
  assert.equal(selectProviderAndModel(current, { ...target, models: [] }, 'manual')?.model, '')
})

test('only ready enabled providers and selectable models can be picked', () => {
  assert.equal(canSelectProvider(entry), true)
  assert.equal(canSelectProvider({ ...entry, enabled: false }), false)
  for (const status of ['loading', 'unavailable', 'error'] as const) {
    assert.equal(canSelectProvider({ ...entry, status }), false)
  }
  assert.equal(canSelectModel(large), true)
  assert.equal(canSelectModel({ ...large, isSelectable: false }), false)
  assert.equal(findModel([large], ' old '), large)
  assert.equal(findModel([large], 'missing'), null)
})

test('pending discovery retains the user’s edit, not the initial model’s thinking option', () => {
  const initialValues = { provider: 'a', model: 'small', thinkingOptionId: 'high' }
  const pending = resolveAgentForm({ entries: [{ ...entry, status: 'loading' }], initialValues })
  const edited = selectModel(pending, null, 'large')
  const resolved = resolveAgentForm({ entries, initialValues, preferences, current: edited, userModified: { model: true } })
  assert.deepEqual(resolved, { ...current, modeId: 'saved' })
})
