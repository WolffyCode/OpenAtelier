// @vitest-environment jsdom
/** A model menu keeps the same profile book through command discovery. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AgentEntry, AgentId, ProfileBook, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { profilePanel } from '../src/client/profiles.ts'
import { hostId } from './support/directory.client.ts'

const id = brandString<AgentId>('cli')
const supplierId = brandString<SupplierId>('official')
const agent: AgentEntry = {
  hostId, id, order: 1, label: 'Agent', availability: 'loading', suppliers: [], modes: [], defaults: {},
  inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: [],
}
const book: ProfileBook = {
  accounts: [{ agentId: id, provider: 'account' }],
  profiles: [{ name: 'Review', id: 'one', revision: '1', provider: 'account', model: 'example' }],
}

it('enables a loading profile in the open menu on the catalog upsert, without reloading the book', () => {
  const agents = createSnapshotStore<readonly AgentEntry[]>([agent])
  const access = vi.fn(async () => book)
  const panel = profilePanel(
    agents, access, mode => ({ label: mode.label, detail: mode.description }), key => key, () => {}, async () => [], () => undefined,
  )
  const rows = () => panel.rows(book, agents.getSnapshot())
  expect(rows()[0]?.issue?.kind).toBe('loading')
  const draw = vi.fn(rows)
  const stop = panel.agents.subscribe(draw)
  agents.set([{ ...agent, availability: 'ready', suppliers: [{
    id: supplierId, label: 'Official', status: 'ready', official: true, providerId: 'account',
    models: [{ id: 'example', label: 'Example', description: '', strengths: [] }],
  }] }])
  expect(draw.mock.results[0]?.value).toMatchObject([{ choice: { agentId: id, supplierId, modelId: 'example' } }])
  expect(access).not.toHaveBeenCalled()
  agents.set([{ ...agent, availability: 'error', detail: 'Command failed' }])
  expect(rows()[0]?.issue).toEqual({ kind: 'failed', reason: 'Command failed' })
  expect(panel.rows({ ...book, accounts: [] }, agents.getSnapshot())[0]?.issue?.kind).toBe('missing')
  stop()
})
