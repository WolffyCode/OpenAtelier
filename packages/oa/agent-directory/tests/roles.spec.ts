import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { McpServerId } from '@openatelier/agent-contracts/extensions'
import type { RoleId, RoleInput, RoleState } from '@openatelier/agent-contracts/roles'
import { expect, it, onTestFinished } from 'vitest'
import { ExtensionStore } from '../src/extension-store.ts'
import { Roles } from '../src/roles.ts'
import { memoryExtensions } from './support/extensions.ts'

const GENERAL = 'general' as RoleId
const roleOf = (name: string, more: Partial<RoleInput> = {}): RoleInput => (
  { name, description: '', prompt: '', skillIds: [], mcpServerIds: [], pluginIds: [], ...more }
)

async function shown(roles: Roles): Promise<RoleState> {
  for await (const state of roles.follow(new AbortController().signal)) return state
  throw new Error('nothing shown')
}

function directory(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-roles-')))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  return root
}

it('comes with one role, which is the default and has its texts in every language', async () => {
  const { roles } = memoryExtensions()
  const state = await shown(roles)
  expect(state.defaultRoleId).toBe(GENERAL)
  expect(state.roles).toMatchObject([{ id: GENERAL, name: { en: 'General', zh: '通用' }, picture: 'general' }])
})

it('makes, changes and forgets roles, none of which may go by the name of another', async () => {
  const { roles } = memoryExtensions()
  const review = await roles.save(roleOf(' Review ', { description: ' Finds faults ', prompt: 'Change nothing.\n' }))
  await expect(roles.save(roleOf('Review'))).rejects.toMatchObject({ code: 'oa/conflict' })
  // In whichever language the user reads it.
  await expect(roles.save(roleOf('通用'))).rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(roles.save(roleOf('  '))).rejects.toMatchObject({ code: 'oa/invalid' })
  await expect(roles.save(roleOf('Gone', { id: 'gone' as RoleId }))).rejects.toMatchObject({ code: 'oa/not-found' })
  expect(await roles.save(roleOf('Review', { id: review, prompt: 'Read only.' }))).toBe(review)
  expect((await shown(roles)).roles[1]).toEqual({ ...roleOf('Review', { prompt: 'Read only.' }), id: review })
  await roles.remove(review)
  expect((await shown(roles)).roles).toHaveLength(1)
})

it('keeps the default role until another takes its place', async () => {
  const { roles } = memoryExtensions()
  await expect(roles.remove(GENERAL)).rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(roles.setDefault('gone' as RoleId)).rejects.toMatchObject({ code: 'oa/not-found' })
  const pages = await roles.save(roleOf('Pages'))
  await roles.setDefault(pages)
  await roles.remove(GENERAL)
  expect(await shown(roles)).toMatchObject({ roles: [{ id: pages }], defaultRoleId: pages })
})

it('takes what is removed from the Host out of every role, and tells whoever follows them', async () => {
  const { roles, extensions } = memoryExtensions()
  const transport = { type: 'http', url: 'https://example.com/mcp', variables: [] } as const
  const { id } = await extensions.saveMcpServer({ name: 'docs', enabled: false, transport })
  const reading = roles.follow(new AbortController().signal)[Symbol.asyncIterator]()
  await reading.next()
  await roles.save(roleOf('Review', { mcpServerIds: [id, 'never-there' as McpServerId] }))
  expect((await reading.next()).value).toMatchObject({ roles: [{ id: GENERAL }, { name: 'Review', mcpServerIds: [id] }] })
  await extensions.removeMcpServer(id)
  expect((await reading.next()).value).toMatchObject({ roles: [{ id: GENERAL }, { name: 'Review', mcpServerIds: [] }] })
})

it('has the same roles when the Host starts again', async () => {
  const root = directory()
  const roles = new Roles(await ExtensionStore.open(root))
  const review = await roles.save(roleOf('Review', { picture: 'review' }))
  await roles.setDefault(review)
  const before = await shown(roles)
  expect(await shown(new Roles(await ExtensionStore.open(root)))).toEqual(before)
})

it('opens a file from before there were roles', async () => {
  const root = directory()
  const { path } = await ExtensionStore.open(root)
  writeFileSync(path, JSON.stringify({ formatVersion: 1, plugins: [], mcpServers: [], instructions: 'Be kind.' }))
  const store = await ExtensionStore.open(root)
  expect(await shown(new Roles(store))).toMatchObject({ roles: [{ id: GENERAL }], defaultRoleId: GENERAL })
  await store.update(() => {})
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ instructions: 'Be kind.', defaultRoleId: GENERAL })
})
