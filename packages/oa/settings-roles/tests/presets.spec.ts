import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { RoleId } from '@openatelier/agent-contracts/roles'
import type { IndexFrame } from '@openatelier/agent-contracts/public'
import type { ModelsSettings } from '@openatelier/settings-models/types'
import { expect, it, onTestFinished } from 'vitest'
import { memoryExtensions } from '../../agent-directory/tests/support/extensions.ts'
import { Presets } from '../src/host/presets.ts'
import type { PresetState } from '../src/types.ts'

/** Tells what there is and each thing sent after it. */
function channel<Value>(first: Value) {
  const readers = new Set<(value: Value) => void>()
  let latest = first
  return {
    send: (value: Value): void => {
      latest = value
      for (const tell of readers) tell(value)
    },
    follow: async function* (signal: AbortSignal): AsyncGenerator<Value> {
      const waiting: Value[] = [latest]
      let wake = Promise.withResolvers<undefined>()
      const tell = (value: Value): void => { waiting.push(value); wake.resolve(undefined) }
      const end = (): void => { wake.resolve(undefined) }
      readers.add(tell)
      signal.addEventListener('abort', end)
      while (!signal.aborted) {
        const next = waiting.shift()
        if (next !== undefined) yield next
        else {
          await wake.promise
          wake = Promise.withResolvers()
        }
      }
      readers.delete(tell)
    },
  }
}

const cli = (id: string, providers: readonly string[], more: object = {}) => (
  { id, name: id, providers: providers.map(provider => ({ id: provider })), ...more }
)
const models = (...clis: object[]): ModelsSettings => ({ clis } as never)
const inFolders = (...cwds: string[]): IndexFrame => (
  { kind: 'baseline', entries: cwds.map((cwd, index) => ({ ref: { hostId: 'host', id: String(index) }, cwd })) } as never
)

function open(clis: ModelsSettings, ...cwds: string[]) {
  const { roles } = memoryExtensions()
  const settings = channel(clis)
  const sessions = channel(inFolders(...cwds))
  const unassigned: string[] = []
  const presets = new Presets({
    library: roles, models: signal => settings.follow(signal), sessions: signal => sessions.follow(signal), unassigned: () => unassigned,
  })
  const ending = new AbortController()
  onTestFinished(() => { ending.abort() })
  const reading = presets.follow(ending.signal)
  const until = async (isRight: (state: PresetState) => boolean): Promise<PresetState> => {
    for (;;) {
      const next = await reading.next()
      if (next.done === true) throw new Error('ended')
      if (isRight(next.value)) return next.value
    }
  }
  return { roles, settings, sessions, presets, unassigned, until, signal: ending.signal }
}

function files(entries: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-presets-')))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  for (const [path, text] of Object.entries(entries)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

function roleIds(state: PresetState, path?: string) {
  const seats = path === undefined ? state.seats : state.directories.find(entry => entry.path === path)?.seats ?? []
  return Object.fromEntries(seats.map(({ cliId, providerId, choice }) => [
    providerId === undefined ? cliId : `${cliId}/${providerId}`, choice.roleId,
  ]))
}

it('tells the role of every CLI and provider, everywhere and in each directory', async () => {
  const root = files({ 'shop/.git/HEAD': '', 'shop/src/a.ts': '', 'blog/a.md': '' })
  const { roles, until } = open(models(cli('claude', ['work', 'glm']), cli('codex', [])), join(root, 'shop/src'), join(root, 'blog'))
  const pages = await roles.save({ name: 'Pages', description: '', prompt: '', skillIds: [], mcpServerIds: [], pluginIds: [] })
  await roles.assign(join(root, 'shop'), { cliId: 'claude' }, pages)
  const state = await until(({ directories }) => directories.length === 2)
  expect(roleIds(state)).toEqual({ 'claude': 'general', 'claude/work': 'general', 'claude/glm': 'general', 'codex': 'general' })
  expect(roleIds(state, join(root, 'shop'))).toEqual({ 'claude': pages, 'claude/work': pages, 'claude/glm': pages, 'codex': 'general' })
  // A conversation deep in a repository belongs to the repository.
  expect(state.placeOf).toEqual({ [join(root, 'shop/src')]: join(root, 'shop'), [join(root, 'blog')]: join(root, 'blog') })
})

it('lists no directory for conversations in no project, also when one was kept', async () => {
  const own = files({})
  const project = files({})
  const { roles, sessions, unassigned, until } = open(models(cli('claude', [])))
  unassigned.push(own)
  await roles.keepDirectories([own])
  await roles.assign(own, { cliId: 'claude' }, 'general' as RoleId)
  sessions.send(inFolders(own, project))
  const state = await until(({ directories }) => directories.length > 0)
  expect(state.directories.map(({ path }) => path)).toEqual([project])
  expect(state.placeOf).toEqual({ [project]: project })
})

it('forgets what is set for what is removed, and nothing else', async () => {
  const { roles, settings, presets, until, signal } = open(models(cli('claude', ['work', 'glm']), cli('codex', ['gate'])))
  void presets.forgetRemoved(signal)
  const general = 'general' as RoleId
  for (const seat of [{ cliId: 'claude', providerId: 'glm' }, { cliId: 'claude' }, { cliId: 'codex', providerId: 'gate' }, { cliId: 'kimi' }]) {
    await roles.assign(undefined, seat, general)
  }
  const kept = async (count: number): Promise<string[]> => {
    for await (const { assignments } of roles.follow(signal)) if (assignments.length === count) return assignments.map(({ cliId }) => cliId)
    return []
  }
  // Turned off is not removed, and neither is one nothing is said of.
  settings.send(models(cli('claude', ['work', 'glm'], { standing: 'off' }), cli('codex', ['gate'])))
  settings.send(models(cli('claude', ['work'], { standing: 'off' }), cli('codex', ['gate'])))
  expect(await kept(3)).toEqual(['claude', 'codex', 'kimi'])
  settings.send(models(cli('claude', ['work']), cli('codex', ['gate'], { standing: 'removed' })))
  expect(await kept(2)).toEqual(['claude', 'kimi'])
  expect(Object.keys(roleIds(await until(({ seats }) => !seats.some(({ cliId }) => cliId === 'codex'))))).toEqual(['claude', 'claude/work'])
})

it('lists what a repository brings, and asks again once a server runs something else', async () => {
  const server = (command: string) => JSON.stringify({ mcpServers: { 'shop-db': { command, args: ['db.js'], env: { DB_PASSWORD: 'hunter2' } } } })
  const root = files({
    '.git/HEAD': '', '.claude/skills/release-check/SKILL.md': '---\ndescription: Goes through the list\n---\nx', '.agents/skills/other/SKILL.md': '---\nname: lint\n---\nx',
    '.claude/agents/copy.md': '---\nname: copy-editor\ndescription: Changes the tone\n---\nx', '.mcp.json': server('node'),
  })
  const { roles, presets, until } = open(models(cli('claude', [])), root)
  const itemsOf = ({ directories }: PresetState) => directories[0]?.items ?? []
  const first = itemsOf(await until(({ directories }) => directories.length === 1))
  expect(first.map(({ id, description }) => [id, description])).toEqual([
    ['skill/release-check', 'Goes through the list'], ['skill/lint', ''], ['mcp/shop-db', ''], ['agent/copy-editor', 'Changes the tone'],
  ])
  const run = first[2]?.run
  expect(run).toMatchObject({ command: 'node db.js', isAgreed: false })
  expect(JSON.stringify(first)).not.toContain('hunter2')
  await roles.agree(root, [run?.fingerprint ?? ''])
  await roles.leaveOut(root, 'skill/lint', true)
  const agreed = itemsOf(await until(state => itemsOf(state).some(({ isLeftOut }) => isLeftOut)))
  expect(agreed[1]).toMatchObject({ id: 'skill/lint', isLeftOut: true })
  expect(agreed[2]?.run?.isAgreed).toBe(true)
  writeFileSync(join(root, '.mcp.json'), server('deno'))
  presets.look()
  expect(itemsOf(await until(state => itemsOf(state)[2]?.run?.command === 'deno db.js'))[2]?.run?.isAgreed).toBe(false)
})
