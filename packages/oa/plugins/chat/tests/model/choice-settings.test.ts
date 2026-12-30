import assert from 'node:assert/strict'
import test from 'node:test'
import { methods, PluginFeed, type PreferenceEdit, type PreferencesFeed, type ProviderSnapshot } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { openingFor, missingDefault } from '../../src/client/model/choices/index.ts'
import { planMode } from '../../src/client/model/choices/controls.ts'
import { agent, fixture, flush, id, opened, providers } from './fixtures.ts'

const modes = [{ id: 'ask', label: 'Ask' }, { id: 'plan', label: 'Plan' }]
const toggle = { key: 'plan_mode', label: 'Plan', type: 'toggle' as const }
const models = ['a', 'b'].map(name => ({
  id: name, label: name, provider: 'codex', defaultThinkingOptionId: name + '0',
  thinkingOptions: ['0', '1', '2', '3'].map(level => ({ id: name + level, label: level })),
}))
const snapshot: ProviderSnapshot = { ...providers, entries: [{ ...providers.entries[0]!, models, modes }] }
const active = { ...agent, model: 'a', availableModes: modes, currentModeId: 'ask', thinkingOptionId: 'a0',
  controls: [toggle], options: { plan_mode: false } }
const guard = { expectedProvider: 'codex' }

test('only unsent changes to the same field coalesce, never across models; failure restores the native value', async (t) => {
  const first = Promise.withResolvers<null>()
  const calls: unknown[] = []
  const edits: PreferenceEdit[] = []
  const f = await opened({
    [methods.providers]: async () => snapshot,
    [methods.setThinking]: async (...args) => {
      calls.push(args)
      if (args[1] === 'a1') return first.promise
      if (args[1] === 'b2') throw new Error('provider rejected b2')
      return null
    },
    [methods.setModel]: async (...args) => { calls.push(args) },
  })
  const { model, feed } = f
  t.after(model.dispose)
  feed.snapshot(active)
  await flush()
  const commands = model.commands.choices
  commands.bindPreferences!({ readPreferences: () => new PluginFeed<PreferencesFeed>(() => {}),
    async editPreferences(edit) { edits.push(edit) } })
  const state = () => model.getSnapshot().choices
  const think = commands.setThinkingOption!
  const setModel = commands.setModel!
  await setModel('claude', 'b')
  await setModel('codex', 'a')
  await think('a0')
  assert.deepEqual(calls, [])
  const writes = [think('a1'), think('a2'), think('a3'), setModel('codex', 'b')]
  assert.equal(state().selection?.thinkingOptionId, 'b0')
  writes.push(think('b1'), think('b2'))
  assert.equal(state().selection?.thinkingOptionId, 'b2')
  assert.deepEqual(calls, [[id, 'a1', guard]])
  assert.deepEqual(edits.at(-1), { provider: 'codex', updates: { model: 'b', thinkingByModel: { b: 'b2' } } })
  assert.equal(edits.length, 5)
  feed.snapshot({ ...active, model: 'b', thinkingOptionId: 'b0' })
  await flush()
  first.resolve(null)
  await Promise.all(writes)
  assert.deepEqual(calls, ['a1', 'a3', 'b', 'b2'].map(choice => [id, choice, guard]))
  assert.equal(state().selection?.thinkingOptionId, 'b0')
  assert.equal(state().settingError?.message, 'provider rejected b2')
  assert.deepEqual(edits.at(-1), { provider: 'codex', updates: { model: 'b' } })
  assert.equal(state().draft.provider, undefined)
  commands.dismissSettingNotice!()
  assert.equal(state().settingError, null)
})

test('live settings use expectedProvider, null reset, exact notice and zero calls for duplicate or invalid changes', async (t) => {
  const calls: unknown[] = []
  const edits: PreferenceEdit[] = []
  const notice = { type: 'warning' as const, message: 'native notice' }
  const { model, feed } = await opened({
    [methods.providers]: async () => snapshot,
    [methods.setModel]: async (...args) => { calls.push(args); if (args[1] === 'b') throw new Error('rejected') },
    [methods.setMode]: async (...args) => { calls.push(args); throw new Error('bad mode') },
    [methods.setOptions]: async (...args) => { calls.push(args); return notice },
  })
  t.after(model.dispose)
  feed.snapshot(active)
  await flush()
  const state = () => model.getSnapshot().choices
  const commands = model.commands.choices
  commands.bindPreferences!({ readPreferences: () => new PluginFeed<PreferencesFeed>(() => {}),
    async editPreferences(edit) { edits.push(edit) } })
  await commands.setModel!('codex', 'b')
  assert.equal(state().selection?.model, 'a')
  assert.deepEqual(edits, [])
  await commands.setModel!('codex', null)
  assert.equal(state().selection?.model, null)
  await commands.setMode!('ask')
  await commands.setMode!('plan')
  assert.equal(state().selection?.modeId, 'ask')
  assert.equal(state().settingError?.message, 'bad mode')
  await commands.setOption!('', true)
  await commands.setOption!('plan_mode', false)
  await commands.setOption!('plan_mode', true)
  await commands.setOption!('plan_mode', true)
  assert.deepEqual(calls, ['b', null, 'plan', { plan_mode: true }].map(value => [id, value, guard]))
  assert.deepEqual(edits, [{ model: '' }, { mode: 'plan' }, { options: { plan_mode: true } }].map(updates => ({ provider: 'codex', updates })))
  assert.equal(state().notice, notice)
  assert.equal(planMode(model.getSnapshot()), true)
})

test('a new connection invalidates old writes even when the same agent still exists', async (t) => {
  const first = Promise.withResolvers<null>()
  const calls: unknown[] = []
  const { model, feed } = await opened({
    [methods.providers]: async () => snapshot,
    [methods.setMode]: async (...args) => { calls.push(args); return first.promise },
    [methods.setModel]: async (...args) => { calls.push(args) },
  })
  t.after(model.dispose)
  feed.snapshot(active)
  await flush()
  const commands = model.commands.choices
  const pending = [commands.setMode!('plan'), commands.setModel!('codex', 'b')]
  await model.connect(fixture().api)
  first.reject(new Error('obsolete'))
  await Promise.all(pending)
  assert.equal(calls.length, 1)
  assert.equal(model.getSnapshot().choices.settingError, null)
  assert.equal(model.getSnapshot().choices.selection?.model, null)
})

test('draft plan mode reads boolean, default, false and keeps a failed read distinct from off', async (t) => {
  const model = createChatModel()
  t.after(model.dispose)
  let options: Record<string, unknown> = { plan_mode: false }
  let defaultValue: boolean | undefined = true
  let error: string | null = null
  const f = fixture({
    [methods.providerControls]: async (input) => {
      assert.deepEqual(input, { provider: 'codex', cwd: '/workspace' })
      return { provider: input.provider, controls: [{ ...toggle, defaultValue }], options, requestId: 'read', fetchedAt: 'now', error }
    },
  })
  await model.connect(f.api)
  const commands = model.commands.choices
  const read = async () => { await commands.loadControls!(); return planMode(model.getSnapshot()) }
  assert.equal(await read(), false)
  options = {}
  assert.equal(await read(), true)
  defaultValue = undefined
  assert.equal(await read(), false)
  error = 'timed out'
  assert.equal(await read(), undefined)
  assert.equal(model.getSnapshot().choices.controlError?.message, error)
  error = null
  await read()
  await commands.setOption!('plan_mode', true)
  assert.deepEqual(openingFor(model.getSnapshot()), { workspaceId: 'workspace',
    config: { cwd: '/workspace', provider: 'codex', providerOptions: { plan_mode: true } } })
})

test('a rejected default workspace invalidates the previously prepared request immediately', async (t) => {
  const model = createChatModel({ text: 'keep' })
  t.after(model.dispose)
  const f = fixture({ [methods.create]: async () => {
    throw Object.assign(new Error('moved'), { code: 'oa:error.workspace-changed', defaultDirectory: '/workspace' })
  } })
  await model.connect(f.api)
  assert.ok(openingFor(model.getSnapshot()))
  await model.commands.composer.send()
  assert.equal(missingDefault(model.getSnapshot()), '/workspace')
  assert.equal(openingFor(model.getSnapshot()), undefined)
  model.commands.choices.setSource!({ kind: 'managed_directory' })
  await flush()
  assert.equal(missingDefault(model.getSnapshot()), undefined)
  assert.ok(openingFor(model.getSnapshot()))
})
