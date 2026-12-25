/** Where reclaude keeps an organization is asked of reclaude; what it does not say speaks against nothing. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { organizationLine, organizations } from '../src/organizations.ts'
import { fakeReclaude } from './support/fake-reclaude.ts'

vi.mock('@openatelier/agent-directory-paseo', async (original) => {
  const { askCommand, ...others } = await original<typeof import('@openatelier/agent-directory-paseo')>()
  const ask: typeof askCommand = (line, question, read) => askCommand(line, { ...question, answerMs: 6000 }, read)
  return { ...others, askCommand: ask }
})

test('the folder is the one named after the organization, else the one of the device', { timeout: 40_000 }, async () => {
  const { command, has, keeps, calls } = fakeReclaude()
  has([{ org_id: 'CODE', device_id: 'dev-1' }, { org_id: 77, device_id: 'dev-2' }, { org_id: 'AWAY', device_id: '../../elsewhere' }])
  const [own, device] = [keeps('org-CODE', 'CODE'), keeps('dev-2', '77')]
  keeps('dev-1', 'CODE')
  const told = vi.fn()
  const stop = organizations.follow(told)
  assert.deepEqual(await Promise.all(['CODE', '77', 'NONE', 'AWAY'].map(code => organizations.look(command, code))), [
    { kind: 'found', directory: own }, { kind: 'found', directory: device }, { kind: 'unknown' }, { kind: 'unsure' },
  ])
  // One question tells of all of them, and it only looks.
  assert.deepEqual(calls(), ['status --check --json'])
  assert.deepEqual([organizations.known(command, '77'), organizations.known(command, 'AWAY')], [{ kind: 'found', directory: device }, undefined])
  assert.equal(told.mock.calls.length, 3)
  await organizations.look(command, 'CODE')
  assert.equal(told.mock.calls.length, 3)
  stop()
  assert.deepEqual(organizationLine(command, 'CODE'), [command, '--org', 'CODE', 'cli'])
})

test('an organization this computer may no longer use is told as that, unless it was signed in to again', { timeout: 40_000 }, async () => {
  const { command, has, keeps } = fakeReclaude()
  has([
    { org_id: 'OUT', device_id: 'dev-1', revoked: true }, { org_id: 'BACK', device_id: 'dev-2', revoked: true },
    { org_id: 'BACK', device_id: 'dev-3', revoked: false },
  ])
  keeps('dev-1', 'OUT')
  keeps('dev-2', 'BACK')
  const now = keeps('dev-3', 'BACK')
  assert.deepEqual(await organizations.look(command, 'OUT'), { kind: 'revoked' })
  assert.deepEqual(await organizations.look(command, 'BACK'), { kind: 'found', directory: now })
})

test('a reclaude that says nothing leaves it open, one that knows no organizations is too old', { timeout: 40_000 }, async () => {
  const silent = fakeReclaude()
  assert.deepEqual(await organizations.look(silent.command, 'CODE'), { kind: 'unsure' })
  const old = fakeReclaude()
  old.explains('Usage: reclaude [options]')
  assert.deepEqual(await organizations.look(old.command, 'CODE'), { kind: 'outdated' })
  assert.deepEqual(await organizations.look('/nowhere/reclaude', 'CODE'), { kind: 'unsure' })
})

test('a reclaude that does not answer in time leaves it open, but a folder of that organization is taken', { timeout: 40_000 }, async () => {
  const { command, hang, keeps } = fakeReclaude()
  hang()
  const directory = keeps('org-CODE', 'CODE')
  assert.deepEqual(await Promise.all(['CODE', 'OTHER'].map(code => organizations.look(command, code))), [{ kind: 'found', directory }, { kind: 'unsure' }])
})
