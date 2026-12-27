import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { createFakeBackend } from '@openatelier/backend-client/testing'
import { expect, it, vi } from 'vitest'
import { archive, archivePlan, isOwned, warningText } from '../src/client/workspaces/archive.ts'
import { workspaceLocales } from '../src/client/workspaces/locales.ts'

const words = workspaceLocales.zh
const first = brandString<OaSessionId>('first')
const second = brandString<OaSessionId>('second')
const owned = { id: 'w', projectId: 'project', worktreeSlug: 'topic', branch: 'topic' }
const folder = { id: 'folder', projectId: null }
const agent = { id: first, workspaceId: 'w' }
const other = { id: second, workspaceId: 'folder' }
const workspaces = [owned, folder]
const plan = archivePlan([first], [agent], workspaces)
const message = '1 file has uncommitted changes that will be deleted.'
const changes = { code: 'worktree.uncommitted_changes', message, params: { files: 1, additions: 1, deletions: 0 } }
const success = { error: null, archivedAt: 'now', requestId: 'archive' }
const blocked = { requestId: 'archive', workspaceId: 'w', archivedAt: null, error: message, warnings: [changes] }
type Confirm = Parameters<typeof archive>[0]['confirm']

function setup() {
  const fake = createFakeBackend()
  const host = fake.backend.host(fake.hostId)
  const confirm = vi.fn<Confirm>().mockResolvedValue('delete')
  fake.answer('workspace.checkArchive', ids => ({
    requestId: 'check', results: ids.map(workspaceId => ({ workspaceId, error: null, warnings: [] })), error: null,
  }))
  fake.answer('workspace.archive', workspaceId => ({ ...success, workspaceId }))
  fake.answer('agents.archive', () => ({ archivedAt: 'now' }))
  return { fake, confirm, input: { host, plan, words, confirm, latestPlan: () => plan } }
}

it('never requests removal of a user git worktree, even for its last conversation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'user-checkout-'))
  const checkout = join(root, 'manual')
  function git(...args: string[]) {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
    })
  }
  try {
    git('init', '-q', '-b', 'main')
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'base', '--allow-empty')
    git('worktree', 'add', '-q', '-b', 'manual', checkout)
    const file = join(checkout, 'keep')
    writeFileSync(file, 'local edits')
    const before = git('worktree', 'list', '--porcelain')
    const workspace = { id: 'w', projectId: 'project', workspaceKind: 'worktree', workspaceDirectory: checkout }
    expect(isOwned(workspace)).toBe(false)
    const { fake, input } = setup()
    const scope = archivePlan([first], [agent], [workspace])
    const receipt = await archive({ ...input, plan: scope, latestPlan: () => scope })
    expect(receipt.chats).toEqual([first])
    expect(fake.requests('workspace.checkArchive')).toHaveLength(0)
    expect(fake.requests('workspace.archive')).toHaveLength(0)
    expect(git('worktree', 'list', '--porcelain')).toBe(before)
    expect(readFileSync(file, 'utf8')).toBe('local edits')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('requires complete lists and counts scheduled and background conversations but not children or archived siblings', () => {
  expect(isOwned(folder)).toBe(true)
  expect(isOwned(owned)).toBe(true)
  const chats = { chats: [first], workspaces: [] }
  expect(archivePlan([first], undefined, workspaces)).toEqual(chats)
  expect(archivePlan([first], [agent], undefined)).toEqual(chats)
  const sibling = { ...agent, id: 'sibling' }
  for (const extra of [{ background: true }, { scheduled: true }, { parent: 'unselected' }]) {
    expect(archivePlan([first], [agent, { ...sibling, ...extra }], workspaces)).toEqual(chats)
  }
  const child = { ...sibling, parent: first }
  expect(archivePlan([first], [agent, child, { ...agent, id: 'old', archivedAt: 'past' }], workspaces))
    .toEqual({ chats: [], workspaces: [{ id: 'w', chats: [first] }] })
})

it('checks the full batch once and archives clean workspaces without force or individual writes', async () => {
  const { fake, input, confirm } = setup()
  const scope = archivePlan([first, second, first], [agent, other], workspaces)
  const receipt = await archive({ ...input, plan: scope, latestPlan: () => scope })
  expect(receipt.workspaces).toEqual(['w', 'folder'])
  expect(fake.requests('workspace.checkArchive').map(call => call.args)).toEqual([[['w', 'folder']]])
  expect(fake.requests('workspace.archive').map(call => call.args)).toEqual([['w'], ['folder']])
  expect(fake.requests('agents.archive')).toHaveLength(0)
  expect(confirm).not.toHaveBeenCalled()
})

it('uses real warning fields and preserves unexpected server messages', () => {
  expect(warningText(changes, 'topic', words)).toBe('1 个没提交的文件会丢，找不回来（加 1 行，减 0 行）。分支 topic 留着。')
  expect(warningText({ code: changes.code, message }, null, words)).toBe(message)
  expect(warningText({ code: 'agents.running', message, params: { count: 3 } }, null, words)).toBe('3 个还在跑的 agent 会停。')
  expect(warningText({ code: 'directory.not_empty', message, params: { entries: 2 } }, null, words)).toContain('2 样东西')
  expect(warningText({ code: 'check_failed', message: 'failure' }, null, words)).toBe('没查出来会丢什么：failure')
  expect(warningText({ code: 'other', message }, null, words)).toBe(message)
})

it.each([true, false])('rechecks without force and asks again only if the losses changed (%s)', async (changed) => {
  const { fake, input, confirm } = setup()
  fake.answer('workspace.checkArchive', () => ({
    requestId: 'inspect', error: null, results: [{ workspaceId: 'w', error: null, warnings: [changes] }],
  }))
  const warnings = changed ? [{ ...changes, params: { ...changes.params, additions: 2 } }] : [changes]
  fake.answer('workspace.archive', (workspaceId, _request, options) => {
    if (!options?.force) return { ...blocked, warnings }
    return { ...success, workspaceId }
  })
  expect((await archive(input)).workspaces).toEqual(['w'])
  expect(confirm).toHaveBeenCalledTimes(changed ? 2 : 1)
  expect(confirm).toHaveBeenLastCalledWith([{ workspaceId: 'w', warnings }])
  const checks = changed ? [['w'], ['w']] : [['w']]
  expect(fake.requests('workspace.archive').map(call => call.args)).toEqual([...checks, ['w', undefined, { force: true }]])
})

it('cancels when new warnings arrive with an error instead of treating the error as final or forcing', async () => {
  const { fake, input, confirm } = setup()
  fake.answer('workspace.archive', () => blocked)
  confirm.mockResolvedValue('cancel')
  expect((await archive(input)).cancelled).toBe(true)
  expect(fake.requests('workspace.archive')).toHaveLength(1)
  expect(fake.requests('agents.archive')).toHaveLength(0)
})

it.each(['throw', 'response', 'entry'])('offers chat-only for the entire selection after a failed inspection (%s)', async (mode) => {
  const { fake, input, confirm } = setup()
  const scope = archivePlan([first, second], [agent, other], workspaces)
  fake.answer('workspace.checkArchive', (ids) => {
    if (mode === 'throw') throw new Error('failed')
    const results = ids.map(workspaceId => ({ workspaceId, warnings: [], error: mode === 'entry' ? 'failed' : null }))
    return { requestId: 'inspect', results, error: mode === 'response' ? 'failed' : null }
  })
  confirm.mockResolvedValue('chats')
  expect((await archive({ ...input, plan: scope, latestPlan: () => scope })).chats).toEqual([first, second])
  expect(confirm).toHaveBeenCalledOnce()
  expect(confirm.mock.calls[0]?.[0][0]?.warnings[0]).toEqual({ code: 'check_failed', message: 'failed' })
  expect(fake.requests('workspace.archive')).toHaveLength(0)
  expect(fake.requests('agents.archive')).toHaveLength(2)
})

it('reports a returned failure without removing the chat, and separately reports a folder left behind on success', async () => {
  const { fake, input } = setup()
  fake.answer('workspace.archive', () => ({ ...success, workspaceId: 'w', archivedAt: null, error: 'declined' }))
  expect(await archive(input)).toMatchObject({ failure: { workspaceId: 'w', message: 'declined' }, workspaces: [], chats: [] })
  fake.answer('workspace.archive', () => ({ ...success, workspaceId: 'w', directoryLeftBehind: { path: '/work', reason: 'busy' } }))
  expect(await archive(input)).toMatchObject({ workspaces: ['w'], leftBehind: [{ workspaceId: 'w', message: '文件夹没删掉：busy' }] })
})

it('does not force-delete a new file added while the second question is open', async () => {
  const { input, fake, confirm } = setup()
  const more = { ...changes, params: { files: 2, additions: 21, deletions: 0 } }
  const newest = { ...changes, params: { files: 3, additions: 41, deletions: 0 } }
  fake.answer('workspace.checkArchive', () => ({
    requestId: 'inspect', error: null, results: [{ workspaceId: 'w', error: null, warnings: [changes] }],
  }))
  confirm.mockResolvedValueOnce('delete').mockResolvedValueOnce('delete').mockResolvedValueOnce('cancel')
  fake.answer('workspace.archive', () => ({ ...blocked, warnings: confirm.mock.calls.length === 1 ? [more] : [newest] }))
  expect(await archive(input)).toMatchObject({ cancelled: true, workspaces: [] })
  expect(confirm).toHaveBeenLastCalledWith([{ workspaceId: 'w', warnings: [newest] }])
  expect(fake.requests('workspace.archive').map(call => call.args)).toEqual([['w'], ['w']])
})

it('falls back to chats when an idle sibling appears while a warning is open', async () => {
  const { fake, input, confirm } = setup()
  let current = [agent]
  fake.answer('workspace.archive', () => blocked)
  confirm.mockImplementation(async () => {
    current = [agent, { id: second, workspaceId: 'w' }]
    return 'delete'
  })
  const latestPlan = async () => archivePlan([first], current, workspaces)
  expect(await archive({ ...input, latestPlan })).toMatchObject({ chats: [first], workspaces: [] })
  expect(fake.requests('workspace.archive').map(call => call.args)).toEqual([['w']])
  expect(fake.requests('agents.archive')[0]?.args).toEqual([first])
})

it('checks each workspace separately and keeps the second if its latest list is incomplete', async () => {
  const { fake, input } = setup()
  const batch = archivePlan([first, second], [agent, other], workspaces)
  const latestPlan = vi.fn().mockReturnValueOnce(batch).mockReturnValue(archivePlan([first, second], undefined, workspaces))
  expect(await archive({ ...input, plan: batch, latestPlan })).toMatchObject({ chats: [second], workspaces: ['w'] })
  expect(fake.requests('workspace.archive').map(call => call.args)).toEqual([['w']])
})

it.each(['workspace', 'force', 'chat'])('returns progress and stops at a lost %s reply', async (step) => {
  const { fake, input } = setup()
  const third = brandString<OaSessionId>('third')
  const fourth = brandString<OaSessionId>('fourth')
  const batch = archivePlan([first, second, third, fourth], [agent, other], workspaces)
  fake.answer('workspace.archive', (workspaceId, _requestId, options) => {
    if (workspaceId === 'w' || step === 'chat') return { ...success, workspaceId }
    if (step === 'force' && !options?.force) return { ...blocked, workspaceId }
    throw new Error('lost')
  })
  fake.answer('agents.archive', () => { throw new Error('lost') })
  const result = await archive({ ...input, plan: batch, latestPlan: () => batch })
  expect(result.workspaces).toEqual(step === 'chat' ? ['w', 'folder'] : ['w'])
  expect(result.unknown).toEqual({ id: step === 'chat' ? third : 'folder', message: 'lost' })
  expect(fake.requests('agents.archive').map(call => call.args)).toEqual(step === 'chat' ? [[third]] : [])
  if (step === 'force') expect(fake.requests('workspace.archive').at(-1)?.args[2]).toEqual({ force: true })
})

it('follows same-workspace descendants but keeps the folder for an unrelated parent cycle or a broken chain', () => {
  const child = { id: 'child', workspaceId: 'w', parent: first }
  const grandchild = { id: 'grandchild', workspaceId: 'w', parent: child.id }
  expect(archivePlan([first], [grandchild, child, agent], workspaces)).toEqual(plan)
  for (const parent of ['missing', grandchild.id, child.id]) {
    expect(archivePlan([first], [grandchild, { ...child, parent }, agent], workspaces)).toEqual({ chats: [first], workspaces: [] })
  }
  expect(archivePlan([first], [grandchild, { ...child, workspaceId: 'folder' }, agent], workspaces).workspaces).toEqual([])
})

it.each(['cancel', 'failure'])('distinguishes removed, declined and untouched items on %s', async (reason) => {
  const { fake, input, confirm } = setup()
  const last = brandString<OaSessionId>('last')
  const batch = archivePlan([first, second, last], [agent, other], workspaces)
  confirm.mockResolvedValue('cancel')
  fake.answer('workspace.archive', (workspaceId) => {
    if (workspaceId === 'w') return { ...success, workspaceId, removedDirectory: true }
    if (reason === 'cancel') return { ...blocked, workspaceId }
    return { ...success, workspaceId, archivedAt: null, error: 'declined' }
  })
  const result = await archive({ ...input, plan: batch, latestPlan: () => batch })
  expect(result.removedDirectories).toEqual(['w'])
  expect(result.cancelled).toBe(reason === 'cancel')
  if (reason === 'failure') {
    expect(result.failure).toEqual({ workspaceId: 'folder', message: 'declined' })
    expect(result.untouched).toEqual({ workspaces: [], chats: [last] })
  } else {
    expect(result.untouched).toEqual({ workspaces: ['folder'], chats: [last, second] })
  }
  expect(fake.requests('agents.archive')).toHaveLength(0)
})

it('hides credentials in warning details and partial archive receipts', async () => {
  const reason = 'before sk-TEST-NOT-A-KEY-123456 after'
  const masked = 'before •••• after'
  expect(warningText({ message: reason }, null, words)).toBe(masked)
  const { fake, input } = setup()
  fake.answer('workspace.archive', () => ({ ...success, workspaceId: 'w', archivedAt: null, error: reason }))
  expect((await archive(input)).failure?.message).toBe(masked)
  fake.answer('workspace.archive', () => { throw new Error(reason) })
  expect((await archive(input)).unknown?.message).toBe(masked)
})

it.each(['before archive', 'before force'])('stops on a failed list read %s with a definite, untouched second workspace', async (when) => {
  const { fake, input } = setup()
  const third = brandString<OaSessionId>('third')
  const batch = archivePlan([first, second, third], [agent, other], workspaces)
  fake.answer('workspace.checkArchive', () => ({
    requestId: 'inspect', error: null, results: [
      { workspaceId: 'w', error: null, warnings: [] }, { workspaceId: 'folder', error: null, warnings: [changes] },
    ],
  }))
  fake.answer('workspace.archive', workspaceId => workspaceId === 'w'
    ? { ...success, workspaceId, removedDirectory: true }
    : { ...blocked, workspaceId })
  const latestPlan = vi.fn().mockResolvedValueOnce(batch)
  if (when === 'before force') latestPlan.mockResolvedValueOnce(batch)
  latestPlan.mockRejectedValue(new Error('list unavailable'))
  const result = await archive({ ...input, plan: batch, latestPlan })
  expect(result.removedDirectories).toEqual(['w'])
  expect(result.failure).toEqual({ workspaceId: 'folder', message: 'list unavailable' })
  expect(result.unknown).toBeUndefined()
  expect(result.untouched).toEqual({ workspaces: ['folder'], chats: [third, second] })
  expect(fake.requests('agents.archive')).toHaveLength(0)
  const calls = fake.requests('workspace.archive').map(call => call.args)
  expect(calls).toEqual(when === 'before force' ? [['w'], ['folder']] : [['w']])
})

it('keeps the worktree when a conversation opens after the warning recheck but before force', async () => {
  const { fake, input } = setup()
  fake.answer('workspace.checkArchive', () => ({
    requestId: 'inspect', error: null, results: [{ workspaceId: 'w', error: null, warnings: [changes] }],
  }))
  let active = [agent]
  fake.answer('workspace.archive', () => {
    active = [agent, { id: second, workspaceId: 'w' }]
    return blocked
  })
  const latestPlan = async () => archivePlan([first], active, workspaces)
  const result = await archive({ ...input, latestPlan })
  expect(result.keptWorkspaces).toEqual(['w'])
  expect(result.chats).toEqual([first])
  expect(result.removedDirectories).toEqual([])
  expect(fake.requests('workspace.archive').map(call => call.args)).toEqual([['w']])
})
