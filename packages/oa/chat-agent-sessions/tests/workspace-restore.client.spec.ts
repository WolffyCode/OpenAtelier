import { agentSnapshot, createFakeBackend } from '@openatelier/backend-client/testing'
import { expect, it } from 'vitest'
import { checkRestore, restore } from '../src/client/workspaces/restore.ts'
import { workspaceLocales } from '../src/client/workspaces/locales.ts'

const words = workspaceLocales.zh
const agent = { id: 'agent', workspaceId: 'w' }
const active = new Set<string>()
const state = { kind: 'recoverable', workspaceId: 'w', workspaceName: 'fixture', action: 'restore', branch: 'topic' } as const

function setup() {
  const fake = createFakeBackend()
  const host = fake.backend.host(fake.hostId)
  fake.answer('workspace.checkRestore', () => state)
  fake.answer('workspace.restore', () => {})
  fake.answer('agents.unarchive', () => {})
  fake.answer('agents.get', () => ({ agent: agentSnapshot(agent), project: null }))
  return { fake, host }
}

it('unarchives just the agent for an active, absent or already unarchived workspace', async () => {
  const { fake, host } = setup()
  await restore(host, agent, new Set(['w']), words)
  await restore(host, { id: 'other' }, active, words)
  fake.answer('workspace.checkRestore', () => ({ kind: 'unavailable', workspaceId: 'w', reason: 'workspace_not_archived', message: 'active' }))
  await restore(host, agent, active, words)
  expect(fake.requests('workspace.checkRestore')).toHaveLength(1)
  expect(fake.requests('workspace.restore')).toHaveLength(0)
  expect(fake.requests('agents.unarchive').map(call => call.args[0])).toEqual(['agent', 'other', 'agent'])
})

it.each([
  ['unarchive', 'topic', undefined],
  ['restore', 'topic', words.restore('topic')],
  ['restore', null, words.restore(null)],
  ['recreate_directory', null, words.recreate],
] as const)('explains %s with branch %s and restores the workspace once', async (action, branch, message) => {
  const { host, fake } = setup()
  fake.answer('workspace.checkRestore', () => ({ ...state, action, branch }))
  const plan = await checkRestore(host, agent, active, words)
  expect(plan.kind).toBe('workspace')
  expect('message' in plan ? plan.message : undefined).toBe(message)
  expect(fake.requests('workspace.restore')).toHaveLength(0)
  expect(await restore(host, agent, active, words)).toEqual({ kind: 'restored' })
  expect(fake.requests('workspace.restore')[0]?.args).toEqual(['w'])
  expect(fake.requests('agents.get')[0]?.args).toEqual([{ agentId: 'agent' }])
  expect(fake.requests('agents.unarchive')).toHaveLength(0)
})

it.each([
  ['project_not_found', words.project_not_found],
  ['project_directory_missing', words.project_directory_missing],
  ['workspace_directory_missing', words.workspace_directory_missing],
  ['workspace_not_found', 'original'],
] as const)('does not write when unavailable for %s', async (reason, message) => {
  const { host, fake } = setup()
  fake.answer('workspace.checkRestore', () => ({ kind: 'unavailable', workspaceId: 'w', reason, message: 'original' }))
  expect(await restore(host, agent, active, words)).toEqual({ kind: 'unavailable', message })
  expect(fake.requests('workspace.restore')).toHaveLength(0)
  expect(fake.requests('agents.unarchive')).toHaveLength(0)
})

it('offers a new inspection on lookup error and keeps a restore refusal verbatim', async () => {
  const { host, fake } = setup()
  fake.answer('workspace.checkRestore', () => { throw new Error('offline') })
  expect(await checkRestore(host, agent, active, words)).toEqual({ kind: 'retry', message: 'offline' })
  fake.answer('workspace.checkRestore', () => state)
  fake.answer('workspace.restore', () => { throw new Error('branch occupied') })
  await expect(restore(host, agent, active, words)).rejects.toThrow('branch occupied')
  expect(fake.requests('agents.get')).toHaveLength(0)
})

it('rechecks after restoring and separately unarchives a conversation archived earlier', async () => {
  const { host, fake } = setup()
  fake.answer('agents.get', () => ({ agent: agentSnapshot({ ...agent, archivedAt: 'earlier' }), project: null }))
  expect(await restore(host, agent, active, words)).toEqual({ kind: 'restored' })
  expect(fake.requests('agents.unarchive')[0]?.args).toEqual(['agent'])
})

it('restarts from the active list after losing the connection between steps', async () => {
  const { host, fake } = setup()
  fake.answer('agents.get', () => { throw new Error('lost') })
  await expect(restore(host, agent, active, words)).rejects.toThrow('lost')
  await restore(host, agent, new Set(['w']), words)
  expect(fake.requests('workspace.restore')).toHaveLength(1)
  expect(fake.requests('agents.unarchive')).toHaveLength(1)
})

it('hides credentials in recovery checks', async () => {
  const { host, fake } = setup()
  fake.answer('workspace.checkRestore', () => { throw new Error('before sk-TEST-NOT-A-KEY-123456 after') })
  expect(await checkRestore(host, agent, active, words)).toEqual({ kind: 'retry', message: 'before •••• after' })
})
