/** The Host owns the read-modify-write sequence for all windows. */
import assert from 'node:assert/strict'
import type { AgentProfile } from '@getpaseo/protocol/messages'
import type { AgentEntry, ProfileRequest, SupplierId } from '@openatelier/agent-contracts/public'
import { brandString } from '@deepseek-ai/dsh-brand'
import { test } from 'vitest'
import { agentEntry } from '../src/catalog.ts'
import { ProfileStore, type ProfileClient } from '../src/profiles.ts'
import { fakePaseo, fakeRuntime, hostId, providerSnapshot, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
const original = { id: 'first', name: 'Review', provider: 'work', model: 'opus', systemPrompt: '  keep\n', modeId: 'default', notes: 'private', options: { quick: true } }
const base = agentEntry(scripted, { hostId }, providerSnapshot(), {
  installation: { availability: 'installed' }, suppliers: new Map(), personas: [], settingsProblems: [],
})
const suppliers = ['work', 'personal'].map(providerId => ({ ...base.suppliers[0]!, providerId, id: brandString<SupplierId>(providerId) }))
const agent: AgentEntry = { ...base, suppliers, order: 0, label: 'Scripted' }
const fields = { name: 'Draft', model: 'opus', provider: 'work' }

function opened() {
  let agentProfiles: AgentProfile[] = [original]
  const client: ProfileClient = {
    getDaemonConfig: async () => ({ config: { agentProfiles } }),
    patchDaemonConfig: async (patch) => {
      assert.deepEqual(Object.keys(patch), ['agentProfiles'])
      agentProfiles = patch.agentProfiles
      return { config: { agentProfiles } }
    },
  }
  const { runtime } = fakeRuntime(fakePaseo().client)
  const store = new ProfileStore({ ...runtime, acquire: async signal => ({ ...await runtime.acquire(signal), client }) })
  return {
    access: (request: ProfileRequest, entry = agent) => store.access(request, {
      resolve: async () => entry,
      controls: async () => [{ type: 'boolean', id: 'quick', name: 'Quick', description: '', currentValue: false }],
    }, signal),
    saved: () => agentProfiles,
  }
}

test('concurrent creates keep both accounts without accepting private fields', async () => {
  const { access, saved } = opened()
  const extra = { apiKey: 'secret', options: { token: 'secret' }, systemPrompt: 'injected' }
  await Promise.all(['work', 'personal'].map(provider => access({ kind: 'create', fields: { ...fields, ...extra, provider } })))
  assert.deepEqual(saved().map(entry => entry.provider), ['work', 'work', 'personal'])
  assert.equal(new Set(saved().map(entry => entry.id)).size, 3)
  assert.deepEqual(Object.keys(saved()[1]!).sort(), ['id', 'model', 'name', 'provider'])
})

test('a stale window cannot overwrite an edit, copy it or remove it', async () => {
  const { access, saved } = opened()
  const ref = (await access({ kind: 'list' }))[0]!
  assert.equal('systemPrompt' in ref || 'options' in ref, false)
  assert.equal(ref.notes, original.notes)
  const results = await Promise.allSettled(['Draft', 'Other'].map(name => access({ kind: 'edit', ref, fields: { ...fields, name, notes: original.notes } })))
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected'])
  await assert.rejects(access({ kind: 'remove', ref }))
  await assert.rejects(access({ kind: 'copy', ref, fields }))
  assert.deepEqual(saved()[0], { id: original.id, ...fields,
    notes: original.notes, options: original.options })
  const edited = (await access({ kind: 'list' }))[0]!
  const copy = (await access({ kind: 'copy', ref: edited, fields: { ...fields, provider: 'personal' } }))[1]!
  assert.equal('systemPrompt' in saved()[1]!, false)
  assert.equal(saved()[1]?.options, undefined)
  assert.deepEqual(await access({ kind: 'move', ref: copy, target: edited }), [copy, edited])
  assert.deepEqual(await access({ kind: 'remove', ref: edited }), [copy])
})

test('provider rename survives but missing, ambiguous, disabled, keyless and retired targets are refused', async () => {
  const { access, saved } = opened()
  const ref = (await access({ kind: 'list' }))[0]!
  const work = suppliers[0]!
  await access({ kind: 'check', ref }, { ...agent, suppliers: [{ ...work, label: 'New name' }] })
  for (const entries of [suppliers.slice(1), [work, work], [{ ...work, unlisted: true as const }],
    [{ ...work, problem: 'key-missing' as const }], [{ ...work, models: [] }]]) {
    const unavailable = { ...agent, suppliers: entries }
    await assert.rejects(access({ kind: 'check', ref }, unavailable))
    await assert.rejects(access({ kind: 'create', fields }, unavailable))
  }
  assert.deepEqual(saved(), [original])
})

test('model controls accept explicit false, keep notes and reject values outside the model controls', async () => {
  const { access, saved } = opened()
  const featureValues = [{ configId: 'quick', value: false }]
  const notes = 'Before submitting changes'
  const result = await access({ kind: 'create', fields: { ...fields, notes, featureValues } })
  assert.deepEqual(saved()[1]?.options, { quick: false })
  assert.deepEqual(result[1]?.featureValues, featureValues)
  assert.equal(result[1]?.notes, notes)
  await assert.rejects(access({ kind: 'create', fields: { ...fields, featureValues: [{ configId: 'env', value: 'secret' }] } }))
  assert.equal(saved().length, 2)
})
