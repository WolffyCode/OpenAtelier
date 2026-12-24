import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ExtensionState, MarketOrigin, McpServerId, PluginId, SkillId } from '@openatelier/agent-contracts/extensions'
import type { ListedServer } from '@openatelier/agent-contracts/host'
import { expect, it, type TestContext } from 'vitest'
import type { Extensions } from '../src/extensions.ts'
import { memoryExtensions } from './support/extensions.ts'

const origin = (entryId: string, version = '1'): MarketOrigin => (
  { sourceId: 'shop', entryId, title: entryId, description: `About ${entryId}`, version, revision: version }
)

function workshop({ onTestFinished }: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-library-')))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return { root, write, ...memoryExtensions(join(root, 'copies')) }
}

async function shown(extensions: Extensions): Promise<ExtensionState> {
  for await (const state of extensions.follow(new AbortController().signal)) return state
  throw new Error('nothing shown')
}

const skill = (text: string, head = '') => `---\nname: notes\ndescription: Sorts notes\n${head}---\n${text}\n`

it('keeps a single skill under its name, apart from the directory it came from', async (context) => {
  const { root, write, extensions } = workshop(context)
  write('mine/notes/SKILL.md', skill('Sort them.'))
  const path = join(root, 'mine/notes')
  const preview = await extensions.inspectSkill(path)
  expect(preview).toMatchObject({ name: 'notes', description: 'Sorts notes', path, runs: [] })
  const { id } = await extensions.addSkill(path, preview.fingerprint)
  const copy = join(root, 'copies/skills/notes/SKILL.md')
  expect(readFileSync(copy, 'utf8')).toContain('Sort them.')
  write('mine/notes/SKILL.md', skill('Now with !`date`'))
  expect((await shown(extensions)).skills).toMatchObject([{ id, name: 'notes', directory: dirname(copy), status: 'ready', hasUpdate: true, runs: [] }])
  await expect(extensions.addSkill(path, preview.fingerprint)).rejects.toMatchObject({ code: 'oa/stale' })
  const again = await extensions.inspectSkill(path)
  expect(again.runs).toEqual([{ kind: 'command', name: 'notes', command: 'date' }])
  expect(await extensions.addSkill(path, again.fingerprint)).toMatchObject({ id, runs: again.runs })
  expect((await shown(extensions)).skills).toHaveLength(1)
  // Another of the same name would take its directory.
  write('other/SKILL.md', skill('Else').replace('notes', 'Notes'))
  const other = await extensions.inspectSkill(join(root, 'other'))
  await expect(extensions.addSkill(join(root, 'other'), other.fingerprint)).rejects.toMatchObject({ code: 'oa/conflict' })
  await extensions.removeSkill(id)
  expect(existsSync(copy)).toBe(false)
  expect(existsSync(join(path, 'SKILL.md'))).toBe(true)
  await expect(extensions.inspectSkill(root)).rejects.toMatchObject({ code: 'oa/invalid', details: { reason: 'There is no SKILL.md in the directory' } })
})

it('refuses a skill whose name leads out of its directory', async (context) => {
  const { root, write, extensions } = workshop(context)
  write('bad/SKILL.md', '---\nname: ../../escape\n---\nx\n')
  expect(await extensions.adoptPackage({ kind: 'skill', directory: join(root, 'bad'), market: origin('bad') })).toMatchObject({ kind: 'refused', why: 'unusable' })
  expect((await shown(extensions)).skills).toEqual([])
  expect(existsSync(join(root, 'escape'))).toBe(false)
})

it('adds a plugin of a market turned off, and shows a newer version that runs something else before taking it', async (context) => {
  const { root, write, extensions } = workshop(context)
  const directory = join(root, 'fetched/kit')
  write('fetched/kit/.codex-plugin/plugin.json', JSON.stringify({ name: 'kit', version: '1', description: 'A kit' }))
  write('fetched/kit/skills/tidy/SKILL.md', '---\nname: tidy\n---\nTidy.\n')
  const first = await extensions.adoptPackage({ kind: 'plugin', directory, market: origin('kit') })
  if (first.kind !== 'added') throw new Error(first.kind)
  const id = first.id as PluginId
  const { plugins: [kit], places } = await shown(extensions)
  expect(places).toEqual({ plugin: join(root, 'copies/plugins'), skill: join(root, 'copies/skills'), mcp: join(root, 'copies/extensions.json') })
  expect(kit?.directory.startsWith(places.plugin)).toBe(true)
  expect(existsSync(join(kit?.directory ?? '', 'skills/tidy/SKILL.md'))).toBe(true)
  expect([kit]).toMatchObject([{ id, name: 'kit', enabled: false, status: 'ready', market: { entryId: 'kit' }, contents: { skills: [{ name: 'tidy' }] } }])
  expect(extensions.added()).toEqual([{ id, kind: 'plugin', market: origin('kit') }])
  await extensions.setPluginEnabled(id, true)
  // Other words run nothing new.
  write('fetched/kit/skills/tidy/SKILL.md', '---\nname: tidy\n---\nTidy well.\n')
  expect(await extensions.adoptPackage({ kind: 'plugin', directory, market: origin('kit', '2'), replaces: id })).toEqual({ kind: 'added', id })
  write('fetched/kit/hooks/hooks.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: './new.sh' }] }] } }))
  const third = { kind: 'plugin', directory, market: origin('kit', '3'), replaces: id } as const
  const differs = await extensions.adoptPackage(third)
  expect(differs).toMatchObject({ kind: 'differs', newer: { runs: [{ kind: 'hook', name: 'Stop', command: './new.sh' }] } })
  expect((await shown(extensions)).plugins).toMatchObject([{ runs: [], market: { version: '2' } }])
  const agreed = differs.kind === 'differs' ? differs.newer.fingerprint : ''
  expect(await extensions.adoptPackage({ ...third, agreed })).toEqual({ kind: 'added', id })
  expect((await shown(extensions)).plugins).toMatchObject([{ id, enabled: true, runs: [{ command: './new.sh' }], market: { version: '3' } }])
  // A second one of that name, and one with a link out of it.
  expect(await extensions.adoptPackage({ kind: 'plugin', directory, market: origin('kit-2') })).toEqual({ kind: 'refused', why: 'name-taken', detail: 'kit' })
  symlinkSync(root, join(directory, 'out'))
  expect(await extensions.adoptPackage({ ...third, market: origin('kit', '4') })).toMatchObject({ kind: 'refused', why: 'unusable' })
})

it('asks for what a server of a market needs, keeps it apart, and gives no agent the server before', async (context) => {
  const { extensions, store } = workshop(context)
  const listed = (version: string, args: readonly string[]): ListedServer => ({
    market: origin('io.example/tickets', version), name: 'io.example/tickets', transport: { type: 'stdio', command: 'npx', args, variables: [{ name: 'MODE', value: 'fast' }] },
    needs: [{ name: 'KEY', isSecret: true, isRequired: true, template: 'Bearer {}' }, { name: 'REGION', isSecret: false, isRequired: false }],
  })
  const first = await extensions.adoptServer(listed('1.0.0', ['-y', 'tickets@1.0.0']))
  if (first.kind !== 'added') throw new Error(first.kind)
  const id = first.id as McpServerId
  const server = async () => (await shown(extensions)).mcpServers[0]
  expect(await server()).toMatchObject({ name: 'io-example-tickets', enabled: false, missing: ['KEY'] })
  const given = async () => (await extensions.resolve({ pluginIds: [], mcpServerIds: [id] })).mcpServers[0]?.server
  const save = async (enabled: boolean) => {
    const { name, transport } = (await server())!
    await extensions.saveMcpServer({ id, name, enabled, transport })
  }
  await save(true)
  expect(await given()).toBeUndefined()
  await extensions.fillMcpServer(id, { KEY: ' k-1 ', REGION: '', OTHER: 'x' })
  expect(await server()).not.toHaveProperty('missing')
  expect(JSON.stringify([await shown(extensions), store.state])).not.toContain('k-1')
  expect(await given()).toMatchObject({ command: 'npx', env: [{ name: 'MODE', value: 'fast' }, { name: 'KEY', value: 'Bearer k-1' }] })
  // A newer version of the same program is taken as it is; another program is shown first.
  expect(await extensions.adoptServer(listed('1.1.0', ['-y', 'tickets@1.1.0']), id)).toEqual({ kind: 'added', id })
  expect(await given()).toMatchObject({ args: ['-y', 'tickets@1.1.0'], env: [{ name: 'MODE' }, { name: 'KEY', value: 'Bearer k-1' }] })
  const other = await extensions.adoptServer(listed('2.0.0', ['-y', 'elsewhere@2.0.0']), id)
  expect(other).toMatchObject({ kind: 'differs', newer: { runs: [{ kind: 'mcp-server', command: 'npx -y elsewhere@2.0.0' }] } })
  expect(await given()).toMatchObject({ args: ['-y', 'tickets@1.1.0'] })
  expect(await extensions.adoptServer(listed('2.0.0', ['-y', 'elsewhere@2.0.0']), id, other.kind === 'differs' ? other.newer.fingerprint : '')).toMatchObject({ kind: 'added' })
  expect(await given()).toMatchObject({ args: ['-y', 'elsewhere@2.0.0'] })
  // Another of that name gets one of its own.
  await extensions.adoptServer(listed('1.0.0', []))
  expect((await shown(extensions)).mcpServers.map(({ name }) => name)).toEqual(['io-example-tickets', 'io-example-tickets-2'])
})

it('shows a skill whose copy is gone as missing, and takes it from the market again', async (context) => {
  const { root, write, extensions } = workshop(context)
  write('fetched/notes/SKILL.md', skill('Sort.'))
  const fetched = { kind: 'skill', directory: join(root, 'fetched/notes'), market: origin('notes') } as const
  const added = await extensions.adoptPackage(fetched)
  const id = (added.kind === 'added' ? added.id : '') as SkillId
  rmSync(join(root, 'copies/skills'), { recursive: true })
  expect((await shown(extensions)).skills).toMatchObject([{ id, status: 'missing', directory: join(root, 'copies/skills/notes'), description: 'About notes' }])
  expect(await extensions.adoptPackage({ ...fetched, replaces: id })).toEqual({ kind: 'added', id })
  expect((await shown(extensions)).skills).toMatchObject([{ id, status: 'ready' }])
})
