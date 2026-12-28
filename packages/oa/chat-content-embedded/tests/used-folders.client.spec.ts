/** Provider reads are played by a fake backend. No CLI or user history is accessed. */
import { createFakeBackend } from '@openatelier/backend-client/testing'
import type { BackendCalls } from '@openatelier/backend-contract'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UsedFolders } from '../src/client/composer/used-folders.ts'

type Answer = Awaited<ReturnType<BackendCalls['project.suggest']>>
type Suggestion = Answer['suggestions'][number]
const now = Date.parse('2026-12-28T12:00:00Z')
const day = 24 * 60 * 60 * 1000
const home = '/home/fixture'
const claude = { id: 'claude-code', suppliers: [{ id: 'claude' }] }
const codex = { id: 'codex', suppliers: [{ id: 'codex' }] }
const both = [claude, codex]

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now) })
afterEach(() => { vi.restoreAllMocks() })

function folder(name: string, count = 3, days = 1, provider = 'claude'): Suggestion {
  return {
    rootPath: home + '/' + name, displayName: name, sessionCount: count, providerIds: [provider],
    lastActivityAt: new Date(now - days * day).toISOString(),
  }
}

function answer(...suggestions: Suggestion[]): Answer {
  return { requestId: 'request', suggestions, providerErrors: [] }
}

function setup() {
  const fake = createFakeBackend()
  const menu = new Set<string>()
  const addProject = vi.fn<ConstructorParameters<typeof UsedFolders>[0]['addProject']>(async (path) => {
    menu.add(path)
    return { ok: true }
  })
  const project = fake.backend.host(fake.hostId).project
  const folders = new UsedFolders({ project, home, addProject })
  const state = () => folders.current.getSnapshot()
  const reads = () => fake.requests('project.suggest').map(call => call.args[0]?.providers?.[0])
  return { fake, menu, addProject, folders, state, reads }
}

it('reads one shared Claude history on demand, one per distinct location, and one per enabled Codex provider', async () => {
  const { fake, menu, folders, reads, state } = setup()
  const agents = [
    { ...claude, suppliers: [{ id: 'claude' }, { id: 'common' }, { id: 'another' }, { id: 'disabled', unlisted: true }] },
    { ...codex, suppliers: [{ id: 'codex' }, { id: 'alternate' }, { id: 'off' }] },
  ]
  const config = {
    claude: { env: { CLAUDE_CONFIG_DIR: '~/shared' } }, another: { env: { CLAUDE_CONFIG_DIR: home + '/shared/' } },
    off: { enabled: false },
  }
  const codexCommand = vi.fn(() => answer())
  fake.answer('project.suggest', (request) => {
    const id = request?.providers?.[0]
    if (id === 'codex' || id === 'alternate') return codexCommand()
    return answer(folder('repo', 4))
  })
  expect(reads()).toEqual([])
  expect(codexCommand).not.toHaveBeenCalled()
  await folders.open(agents, config, menu)
  expect(reads()).toEqual(['claude', 'codex', 'alternate'])
  expect(state()?.rows[0]).toMatchObject({ commands: ['Claude'], sessionCount: 4 })
  expect(codexCommand).toHaveBeenCalledTimes(2)
  expect(fake.requests('project.suggest')[0]?.args).toEqual([{ providers: ['claude'], since: '2025-12-28T12:00:00.000Z', limit: 50 }])
  folders.close()
  await folders.open(agents, { ...config, another: { env: { CLAUDE_CONFIG_DIR: '/separate' } } }, menu)
  expect(reads()).toEqual(['claude', 'codex', 'alternate', 'another'])
  expect(state()?.rows[0]).toMatchObject({ commands: ['Claude'], sessionCount: 8 })
  vi.mocked(Date.now).mockReturnValue(now + 5 * 60_000)
  folders.close()
  await folders.open(agents, config, menu)
  expect(codexCommand).toHaveBeenCalledTimes(4)
})

it('shows faster answers immediately, merges the latest date and counts, and preserves manual choices', async () => {
  const { fake, folders, menu, state } = setup()
  const late = Promise.withResolvers<Answer>()
  fake.answer('project.suggest', request => request?.providers?.[0] === 'claude'
    ? answer(folder('first', 4, 5), folder('next', 2, 2))
    : late.promise)
  const loading = folders.open(both, {}, menu)
  await vi.waitFor(() => { expect(state()?.rows).toHaveLength(2) })
  expect(state()?.reading).toEqual(['Codex'])
  expect(state()?.selected).toBe(1)
  folders.check(home + '/first', false)
  late.resolve(answer(folder('first', 2, 1, 'codex'), folder('next', 1, 3, 'codex')))
  await loading
  expect(state()?.rows).toMatchObject([
    { pathLabel: '~/first', sessionCount: 6, checked: false, commands: ['Claude', 'Codex'], lastActivityAt: folder('first').lastActivityAt },
    { pathLabel: '~/next', sessionCount: 3, checked: true, commands: ['Claude', 'Codex'] },
  ])
})

it('keeps older folders visible, uses both thresholds and excludes folders already on the menu', async () => {
  const { fake, folders, menu, state } = setup()
  menu.add(home + '/listed')
  fake.answer('project.suggest', () => answer(
    folder('listed'), folder('two', 2), folder('recent', 3, 29), folder('edge', 3, 30), folder('old', 5, 31), folder('last-year', 7, 363),
  ))
  await folders.open([claude], {}, menu)
  expect(state()?.rows.map(row => [row.displayName, row.checked])).toEqual([
    ['two', false], ['recent', true], ['edge', true], ['old', false], ['last-year', false],
  ])
})

it('joins in-flight reads and caches a late answer without publishing into a closed panel', async () => {
  const { fake, folders, menu, state, reads } = setup()
  const delayed = Promise.withResolvers<Answer>()
  fake.answer('project.suggest', () => delayed.promise)
  const first = folders.open([codex], {}, menu)
  folders.close()
  const second = folders.open([codex], {}, menu)
  folders.close()
  delayed.resolve(answer(folder('late')))
  await Promise.all([first, second])
  expect(state()).toBeUndefined()
  await folders.open([codex], {}, menu)
  expect(reads()).toEqual(['codex'])
  expect(state()?.rows[0]?.displayName).toBe('late')
})

it('retries only the unread provider and keeps the successful rows usable without exposing keys', async () => {
  const { fake, folders, menu, state, reads } = setup()
  fake.answer('project.suggest', request => request?.providers?.[0] === 'claude' ? answer(folder('ok'))
    : { ...answer(), providerErrors: [{ provider: 'codex', message: 'key sk-TEST-NOT-A-KEY-123456 refused' }] })
  await folders.open(both, {}, menu)
  expect(state()).toMatchObject({ errors: [{ cli: 'Codex', message: 'key •••• refused' }], canAdd: true })
  await folders.add()
  expect([...menu]).toEqual([home + '/ok'])
  expect(state()).toBeUndefined()
  fake.answer('project.suggest', () => answer())
  await folders.open(both, {}, menu)
  expect(reads()).toEqual(['claude', 'codex', 'codex'])
  expect(state()).toMatchObject({ rows: [], empty: 'none', canAdd: false })
  expect(fake.requests('project.add')).toEqual([])
})

it('distinguishes an empty answer from all providers failing', async () => {
  const { fake, folders, menu, state } = setup()
  fake.answer('project.suggest', () => { throw new Error('unavailable') })
  await folders.open(both, {}, menu)
  expect(state()?.empty).toBe('failed')
  expect(state()?.errors).toEqual([{ cli: 'Claude', message: 'unavailable' }, { cli: 'Codex', message: 'unavailable' }])
  folders.close()
  fake.answer('project.suggest', () => answer())
  await folders.open(both, {}, menu)
  expect(state()?.empty).toBe('none')
})

it('adds in list order, keeps the middle failure and blocks changes until completion', async () => {
  const { fake, folders, menu, state, addProject } = setup()
  fake.answer('project.suggest', () => answer(folder('last', 3, 3), folder('middle', 3, 2), folder('first')))
  await folders.open([claude], {}, menu)
  const first = Promise.withResolvers<boolean>()
  addProject.mockImplementationOnce(async (path) => {
    await first.promise
    menu.add(path)
    return { ok: true }
  }).mockRejectedValueOnce(new Error('gone'))
  const adding = folders.add()
  folders.check(home + '/middle', false)
  expect(state()).toMatchObject({ adding: true, canAdd: false, selected: 3 })
  expect(addProject).toHaveBeenCalledTimes(1)
  first.resolve(true)
  await adding
  expect(addProject.mock.calls.flat()).toEqual(['first', 'middle', 'last'].map(name => home + '/' + name))
  expect(state()?.rows).toMatchObject([{ displayName: 'middle', failure: 'gone', checked: true }])
  expect([...menu]).toEqual([home + '/first', home + '/last'])
  await folders.add()
  expect(state()).toBeUndefined()
})

it('keeps a newly preselected row for another click when its response arrives during addition', async () => {
  const { fake, folders, menu, state, addProject } = setup()
  const late = Promise.withResolvers<Answer>()
  fake.answer('project.suggest', request => request?.providers?.[0] === 'claude' ? answer(folder('first')) : late.promise)
  const loading = folders.open(both, {}, menu)
  await vi.waitFor(() => { expect(state()?.canAdd).toBe(true) })
  addProject.mockImplementationOnce(async () => {
    late.resolve(answer(folder('next')))
    await loading
    return { ok: true }
  })
  await folders.add()
  expect(state()).toMatchObject({ canAdd: true, selected: 1, rows: [{ displayName: 'next' }] })
  expect(addProject).toHaveBeenCalledTimes(1)
})

it('keeps successful answers offline and ignores a late reply from the disconnected read after reconnect', async () => {
  const { fake, folders, menu, state, reads } = setup()
  const lost = Promise.withResolvers<Answer>()
  fake.answer('project.suggest', request => request?.providers?.[0] === 'claude' ? answer(folder('ready')) : lost.promise)
  const initial = folders.open(both, {}, menu)
  await vi.waitFor(() => { expect(state()?.selected).toBe(1) })
  await folders.setOnline(false)
  expect(state()).toMatchObject({ canAdd: false, rows: [{ displayName: 'ready' }] })
  fake.answer('project.suggest', () => answer(folder('new')))
  await folders.setOnline(true)
  lost.resolve(answer(folder('old')))
  await initial
  expect(reads()).toEqual(['claude', 'codex', 'codex'])
  expect(state()?.rows.map(row => row.displayName)).toEqual(['ready', 'new'])
})

it('retains an explicit add refusal, masks its credential and still adds the remaining folder', async () => {
  const { fake, folders, menu, state, addProject } = setup()
  fake.answer('project.suggest', () => answer(folder('missing'), folder('available')))
  await folders.open([claude], {}, menu)
  addProject.mockResolvedValueOnce({ ok: false, error: 'refused sk-TEST-NOT-A-KEY-123456' })
  await folders.add()
  expect(state()?.rows).toMatchObject([{ displayName: 'missing', failure: 'refused ••••', checked: true }])
  expect([...menu]).toEqual([home + '/available'])
})

it('does not claim that nothing was found while one provider could not be read', async () => {
  const { fake, folders, menu, state } = setup()
  fake.answer('project.suggest', (request) => {
    if (request?.providers?.[0] === 'codex') throw new Error('unavailable')
    return answer()
  })
  await folders.open(both, {}, menu)
  expect(state()).toMatchObject({ rows: [], empty: 'failed', errors: [{ cli: 'Codex', message: 'unavailable' }] })
})

it('keeps the folders and choices on screen when a refresh fails before the connection is reported lost', async () => {
  const { fake, folders, menu, state } = setup()
  fake.answer('project.suggest', () => answer(folder('kept'), folder('unchecked', 3, 2)))
  await folders.open([claude], {}, menu)
  folders.check(home + '/unchecked', false)
  vi.mocked(Date.now).mockReturnValue(now + 5 * 60_000)
  fake.answer('project.suggest', () => { throw new Error('Connection lost') })
  await folders.open([claude], {}, menu)
  await folders.setOnline(false)
  expect(state()?.rows.map(row => [row.displayName, row.checked])).toEqual([['kept', true], ['unchecked', false]])
})

it('preserves prior suggestions across a provider error response and retries without double counting', async () => {
  const { fake, folders, state, menu, reads } = setup()
  fake.answer('project.suggest', () => answer(folder('kept'), folder('updated')))
  await folders.open([claude], {}, menu)
  folders.check(home + '/kept', false)
  vi.mocked(Date.now).mockReturnValue(now + 5 * 60_000)
  fake.answer('project.suggest', () => ({
    ...answer(folder('updated', 5)), providerErrors: [{ provider: 'claude', message: 'partial' }],
  }))
  await folders.open([claude], {}, menu)
  expect(state()).toMatchObject({
    errors: [{ cli: 'Claude', message: 'partial' }],
    rows: [{ displayName: 'kept', checked: false }, { displayName: 'updated', sessionCount: 5 }],
  })
  fake.answer('project.suggest', () => answer(folder('updated', 6)))
  await folders.open([claude], {}, menu)
  expect(reads()).toHaveLength(3)
  expect(state()).toMatchObject({ errors: [], rows: [{ displayName: 'updated', sessionCount: 6 }] })
  expect(state()?.rows).toHaveLength(1)
})
