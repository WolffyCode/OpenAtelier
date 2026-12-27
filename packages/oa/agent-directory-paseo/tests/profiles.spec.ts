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
    access: (request: ProfileRequest, entry = agent) => store.access(request, { resolve: async () => entry }, signal),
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
  assert.equal('systemPrompt' in ref || 'options' in ref || 'notes' in ref, false)
  const results = await Promise.allSettled(['Draft', 'Other'].map(name => access({ kind: 'edit', ref, fields: { ...fields, name } })))
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected'])
  await assert.rejects(access({ kind: 'remove', ref }))
  await assert.rejects(access({ kind: 'copy', ref, fields }))
  assert.deepEqual(saved()[0], { id: original.id, ...fields,
    systemPrompt: original.systemPrompt, notes: original.notes, options: original.options })
  const edited = (await access({ kind: 'list' }))[0]!
  const copy = (await access({ kind: 'copy', ref: edited, fields: { ...fields, provider: 'personal' } }))[1]!
  assert.equal(saved()[1]?.systemPrompt, original.systemPrompt)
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
