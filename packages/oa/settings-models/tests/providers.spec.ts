/** The providers of each CLI are read from and written to where the CLI keeps them, and a key is only ever in the store. */
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { ModelsSettings, SaveResult } from '../src/types.ts'
import { fakeReclaude } from '../../agent-claude/tests/support/fake-reclaude.ts'
import { input, openHost } from './host-context.ts'

const CLAUDE = 'claude-code'
const DEEPSEEK = 'builtin:deepseek'

function idOf(result: SaveResult): string {
  if (result.kind === 'refused') throw new Error(JSON.stringify(result.issues))
  return result.id
}

async function providersOf(host: ReturnType<typeof openHost>, cliId: string) {
  const cli = (await host.read()).clis.find(({ id }) => id === cliId)
  if (cli === undefined) throw new Error(`No ${cliId}`)
  return cli
}

it('adds a provider to Claude Code: its key goes to the store, and its settings only name it', async () => {
  const host = openHost()
  const id = idOf(await host.registry.save(CLAUDE, undefined, input({ note: 'plan' })))
  const [written] = host.config('claude').suppliers as [Record<string, unknown>]
  expect(written).toEqual({
    id, label: 'GLM', note: 'plan', baseUrl: 'https://relay.example.invalid/api', credential: expect.stringMatching(/^OA_CLAUDE_GLM_/) as string,
    models: [{ id: 'glm', label: 'GLM', contextWindow: 1_000_000, defaultStrength: 'high', strengths: [{ id: 'low', label: 'low' }, { id: 'high', label: 'high' }] }],
  })
  expect(host.keys.get(written.credential as string)).toBe('secret-key-value')
  const told = await host.read()
  expect(JSON.stringify([told, host.config('claude')])).not.toContain('secret-key-value')
  const [own, added] = (await providersOf(host, CLAUDE)).providers
  expect([own?.id, own?.way, own?.isOn, added?.key]).toEqual(['official', 'own', false, { isStored: true, preview: 'sec…' }])
})

it('changes a provider without losing what the page does not show, and keeps a key nobody touched', async () => {
  const before = {
    id: 'relay', label: 'Relay', baseUrl: 'https://old.example.invalid', credential: 'RELAY', aliases: { haiku: 'small' }, disallowedTools: ['WebSearch'],
    models: [{ id: 'glm', label: 'GLM', description: 'Good', strengths: [{ id: 'low', label: 'Low' }] }],
  }
  const host = openHost({ claude: { configDirectory: '/c', suppliers: [before], defaultSupplier: 'relay' } })
  host.keys.set('RELAY', 'kept')
  idOf(await host.registry.save(CLAUDE, 'relay', input({ name: 'Renamed', key: { kind: 'keep' }, aliases: { haiku: 'small' }, more: '{"permissions":{"deny":["WebSearch"]}}' })))
  expect(host.config('claude')).toMatchObject({
    configDirectory: '/c', defaultSupplier: 'relay',
    suppliers: [{ id: 'relay', label: 'Renamed', credential: 'RELAY', aliases: { haiku: 'small' }, disallowedTools: ['WebSearch'], models: [{ description: 'Good' }] }],
  })
  expect(host.keys.get('RELAY')).toBe('kept')
  idOf(await host.registry.save(CLAUDE, 'relay', input({ key: { kind: 'set', value: 'new' } })))
  expect(host.keys.get('RELAY')).toBe('new')
})

it('forgets the key with its provider, unless another CLI has the same one', async () => {
  const supplier = (id: string) => ({ id, label: id, baseUrl: 'https://relay.example.invalid', credential: 'SHARED', models: [{ id: 'm', label: 'M' }] })
  const host = openHost({ claude: { suppliers: [supplier('a')], defaultSupplier: 'a' }, codex: { suppliers: [supplier('b')] } })
  host.keys.set('SHARED', 'k')
  await host.registry.change(CLAUDE, providers => providers.remove('a'))
  expect(host.config('claude')).toEqual({ suppliers: [] })
  expect(host.keys.has('SHARED')).toBe(true)
  await host.registry.change('codex', providers => providers.remove('b'))
  expect(host.keys.has('SHARED')).toBe(false)
})

it('puts the own account among the others, offers it or not, and lets go of a default that is turned off', async () => {
  const supplier = { id: 'a', label: 'A', baseUrl: 'https://relay.example.invalid', credential: 'A', models: [{ id: 'm', label: 'M' }] }
  const host = openHost({ claude: { suppliers: [supplier] } })
  await host.registry.change(CLAUDE, providers => providers.order(['a', 'official']))
  await host.registry.change(CLAUDE, providers => providers.turn('official', true))
  await host.registry.change(CLAUDE, providers => providers.setDefault('a'))
  const cli = await providersOf(host, CLAUDE)
  expect([cli.providers.map(({ id, isOn }) => [id, isOn]), cli.defaultProviderId]).toEqual([[['a', true], ['official', true]], 'a'])
  await host.registry.change(CLAUDE, providers => providers.turn('a', false))
  expect(host.config('claude')).toEqual({ official: { position: 1, enabled: true }, suppliers: [{ ...supplier, enabled: false }] })
  await host.registry.change(CLAUDE, providers => providers.turn('a', true))
  expect(host.config('claude').suppliers).toEqual([supplier])
})

it('refuses what cannot be used, and writes nothing then', async () => {
  const host = openHost()
  const refusal = async (patch: Parameters<typeof input>[0]) => {
    const result = await host.registry.save(CLAUDE, undefined, input(patch))
    return result.kind === 'refused' ? result.issues.map(({ field, fault, index }) => [field, fault, ...index === undefined ? [] : [index]].join(' ')) : 'saved'
  }
  expect(await refusal({ name: ' ' })).toEqual(['name missing'])
  expect(await refusal({ address: 'http://relay.example.invalid' })).toEqual(['address malformed'])
  expect(await refusal({ key: { kind: 'set', value: '' } })).toEqual(['key missing'])
  expect(await refusal({ models: [] })).toEqual(['models missing'])
  const model = { id: 'm', name: 'M', strengths: [] }
  expect(await refusal({ models: [model, { ...model, contextWindow: 0 }, { ...model, id: '' }] })).toEqual(['model-id taken 1', 'context malformed 1', 'model-id missing 2'])
  expect(host.config('claude')).toEqual({})
  expect(await refusal({ address: 'http://127.0.0.1:8080', key: { kind: 'keep' } })).toBe('saved')
  expect((host.config('claude').suppliers as [object])[0]).not.toHaveProperty('credential')
})

it('starts Claude Code by another command: the line is taken apart, secret variables are stored, and no two share a directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oa-models-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const command = join(root, 'claude work')
  writeFileSync(command, '#!/bin/sh\n')
  chmodSync(command, 0o755)
  mkdirSync(join(root, 'config'))
  symlinkSync(join(root, 'config'), join(root, 'link'))
  const host = openHost()
  const work = input({
    way: 'command', name: 'Work', command: `"${command}" --org 7`, directory: join(root, 'config'),
    variables: [{ name: 'REGION', value: 'east', isStored: false }, { name: 'TEAM_TOKEN', value: 'hush', isStored: false }],
  })
  const id = idOf(await host.registry.save(CLAUDE, undefined, work))
  const { launch, environment } = (host.config('claude').suppliers as [Record<string, unknown>])[0]
  expect({ launch, environment }).toEqual({
    launch: { command, arguments: ['--org', '7'], configDirectory: join(root, 'config') },
    environment: [{ name: 'REGION', value: 'east' }, { name: 'TEAM_TOKEN', credential: expect.stringMatching(/TEAM_TOKEN/) as string }],
  })
  expect([...host.keys.values()]).toContain('hush')
  const shown = (await providersOf(host, CLAUDE)).providers.find(provider => provider.id === id)
  expect([shown?.command, shown?.variables]).toEqual([`"${command}" --org 7`, [
    { name: 'REGION', value: 'east', isStored: false }, { name: 'TEAM_TOKEN', value: 'hus…', isStored: true },
  ]])
  // The masked value goes back as it came and does not replace the secret.
  idOf(await host.registry.save(CLAUDE, id, { ...work, variables: shown?.variables ?? [] }))
  expect([...host.keys.values()]).toContain('hush')
  expect(await host.registry.save(CLAUDE, undefined, { ...work, directory: join(root, 'link') })).toEqual({ kind: 'refused', issues: [{ field: 'directory', fault: 'taken' }] })
  expect(await host.registry.save(CLAUDE, undefined, { ...work, command: join(root, 'none'), directory: join(root, 'nowhere') })).toEqual({
    kind: 'refused', issues: [{ field: 'command', fault: 'not-found' }, { field: 'directory', fault: 'not-found' }],
  })
  idOf(await host.registry.save(CLAUDE, id, { ...work, variables: [] }))
  expect([...host.keys.values()]).not.toContain('hush')
})

it('shows the provider DeepSeek comes with, and writes only what was changed of it', async () => {
  const host = openHost()
  const [own] = (await providersOf(host, DEEPSEEK)).providers
  expect(own).toMatchObject({ id: 'deepseek-official', isFixed: true, address: 'https://api.deepseek.com/anthropic', key: { isStored: true }, models: [{ id: 'deepseek-flash', contextWindow: 1_048_576, strengths: ['off', 'low', 'high', 'max'] }] })
  const same = input({ name: '', address: own!.address, key: { kind: 'keep' }, models: own!.models })
  idOf(await host.registry.save(DEEPSEEK, 'deepseek-official', same))
  expect(host.config('own')).toEqual({})
  idOf(await host.registry.save(DEEPSEEK, 'deepseek-official', { ...same, models: [{ ...own!.models[0]!, contextWindow: 500_000, defaultStrength: 'max' }] }))
  expect(host.config('own')).toEqual({ reasoningEffort: 'max', models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', contextWindow: 500_000, inputModalities: ['text', 'image'] }] })
})

it('adds another provider to DeepSeek and keeps its order, note and default beside it', async () => {
  const host = openHost()
  const id = idOf(await host.registry.save(DEEPSEEK, undefined, input({ note: 'plan', protocol: 'anthropic-messages' })))
  expect(host.config('others')).toEqual({ providers: { [id]: {
    displayName: 'GLM', baseURL: 'https://relay.example.invalid/api', api: 'anthropic-messages', reasoning: 'high', apiKeyEnv: expect.stringMatching(/^OA_DEEPSEEK_/) as string,
    models: [{ id: 'glm', name: 'GLM', contextWindow: 1_000_000, reasoningEfforts: { low: 'low', high: 'high' } }],
  } } })
  await host.registry.change(DEEPSEEK, providers => providers.order([id, 'deepseek-official']))
  await host.registry.change(DEEPSEEK, providers => providers.setDefault(id))
  await host.registry.change(DEEPSEEK, providers => providers.turn('deepseek-official', false))
  expect(host.config('offering')).toEqual({ defaultSupplier: id, suppliers: [{ id, note: 'plan' }, { id: 'deepseek-official', enabled: false }] })
  const cli = await providersOf(host, DEEPSEEK)
  expect(cli.providers.map(({ id: shown, note, isOn }) => [shown, note, isOn])).toEqual([[id, 'plan', true], ['deepseek-official', '', false]])
  await host.registry.change(DEEPSEEK, providers => providers.remove(id))
  expect([host.config('others'), host.config('offering')]).toEqual([{ providers: {} }, { suppliers: [{ id: 'deepseek-official', enabled: false }] }])
  expect([...host.keys.keys()]).toEqual(['DEEPSEEK_API_KEY'])
})

it('keeps what a model of DeepSeek has besides, and does not write down what only the catalog says', async () => {
  const written = { id: 'unsized', input: ['text', 'image'] }
  const spelled = { id: 'spelled', name: 'Spelled', reasoningEfforts: { off: null, high: 'ultra' } }
  const host = openHost({ others: { providers: { gate: { displayName: 'Gate', baseURL: 'https://g.example.invalid', headers: { 'X-Team': 'a' }, api: 'openai-completions', models: [written, spelled] } } } })
  const gate = (await providersOf(host, DEEPSEEK)).providers.find(({ id }) => id === 'gate')!
  expect(gate.models).toEqual([
    { id: 'unsized', name: 'Catalog unsized', strengths: ['low', 'high'], contextWindow: 64_000, more: '{"input":["text","image"]}' },
    { id: 'spelled', name: 'Spelled', strengths: ['off', 'high'], contextWindow: 1_048_576, spellings: { high: 'ultra' } },
  ])
  const [first, second] = gate.models
  idOf(await host.registry.save(DEEPSEEK, 'gate', input({ name: 'Gate', address: gate.address, protocol: gate.protocol!, more: gate.more!, models: [first!, { ...second!, strengths: ['off', 'low', 'high'] }] })))
  expect((host.config('others').providers as Record<string, unknown>).gate).toMatchObject({
    headers: { 'X-Team': 'a' }, models: [written, { ...spelled, reasoningEfforts: { off: null, low: 'low', high: 'ultra' } }],
  })
})

it('tells a window of a change made elsewhere, and of each one once', async () => {
  const host = openHost()
  const ending = new AbortController()
  const told = host.registry.follow(ending.signal)
  await told.next()
  host.keys.delete('DEEPSEEK_API_KEY')
  host.emit('llm/adapters-updated')
  const change = await told.next()
  expect((change.value as ModelsSettings).clis[0]?.providers[0]?.key).toEqual({ isStored: false })
  ending.abort()
  expect((await told.next()).done).toBe(true)
})

it('keeps what the settings file has besides, and never a key in it', async () => {
  const host = openHost()
  const more = '{"cleanupPeriodDays":9,"permissions":{"deny":["WebSearch"]}}'
  const id = idOf(await host.registry.save(CLAUDE, undefined, input({ more, keyVariable: 'ANTHROPIC_API_KEY', aliases: { haiku: 'glm' }, variables: [{ name: 'TEAM_TOKEN', value: 'hush', isStored: false }] })))
  expect(host.config('claude').suppliers).toMatchObject([{ settings: '{"cleanupPeriodDays":9}', disallowedTools: ['WebSearch'], keyVariable: 'ANTHROPIC_API_KEY', aliases: { haiku: 'glm' }, environment: [{ name: 'TEAM_TOKEN' }] }])
  expect(JSON.stringify(host.config('claude'))).not.toContain('hush')
  const shown = (await providersOf(host, CLAUDE)).providers.find(provider => provider.id === id)
  expect([shown?.more, shown?.keyVariable, shown?.aliases, shown?.variables[0]?.value]).toEqual([more, 'ANTHROPIC_API_KEY', { haiku: 'glm' }, 'hus…'])
  const refused = async (cliId: string, text: string) => host.registry.save(cliId, undefined, input({ more: text }))
  expect(await refused('codex', '[mcp_servers.x]\nhttp_headers = { Authorization = "Bearer abcdefghijkl" }')).toEqual({ kind: 'refused', issues: [{ field: 'file', fault: 'secret' }] })
  expect(await refused(CLAUDE, '[]')).toEqual({ kind: 'refused', issues: [{ field: 'file', fault: 'malformed' }] })
})

it('hides a key someone wrote into the settings by hand', async () => {
  const settings = '[mcp_servers.x]\nhttp_headers = { Authorization = "Bearer abcdefghijkl" }'
  const host = openHost({ codex: { suppliers: [{ id: 'gate', label: 'Gate', baseUrl: 'https://g.example.invalid', models: [{ id: 'm', label: 'M' }], settings }] } })
  const gate = (await providersOf(host, 'codex')).providers.find(({ id }) => id === 'gate')
  expect(gate?.more).toBe('[mcp_servers.x]\nhttp_headers = { Authorization = "••••••••" }')
})

it('keeps the settings and variables of the own account, and offers all its models while none was picked', async () => {
  const host = openHost({ claude: { official: { position: 2, enabled: true } } })
  const variables = [{ name: 'REGION', value: 'east', isStored: false }]
  idOf(await host.registry.save(CLAUDE, 'official', input({ way: 'own', models: [], variables, more: '{"language":"zh"}' })))
  expect(host.config('claude').official).toEqual({ position: 2, enabled: true, environment: [{ name: 'REGION', value: 'east' }], settings: '{"language":"zh"}' })
  idOf(await host.registry.save(CLAUDE, 'official', input({ way: 'own', models: [], variables: [] })))
  expect(host.config('claude').official).toEqual({ position: 2, enabled: true })
})

it('turns a CLI off and on, which keeps everything configured of it', async () => {
  const suppliers = [{ id: 'a', label: 'A', baseUrl: 'https://a.example.invalid', credential: 'A', models: [{ id: 'm', label: 'M' }] }]
  const host = openHost({ codex: { suppliers }, directory: { timeoutMs: 5 } })
  await host.registry.turnCli('codex', false)
  expect([(await providersOf(host, 'codex')).standing, host.config('directory')]).toEqual(['off', { timeoutMs: 5, standings: { codex: 'off' } }])
  await host.registry.turnCli('codex', true)
  expect([(await providersOf(host, 'codex')).standing, host.config('directory'), host.config('codex')]).toEqual([undefined, { timeoutMs: 5, standings: {} }, { suppliers }])
})

it('removes a CLI: what runs is stopped, its providers and keys are gone, and it can be taken back empty', async () => {
  const supplier = (id: string, credential: string) => ({ id, label: id, baseUrl: 'https://a.example.invalid', credential, models: [{ id: 'm', label: 'M' }] })
  const conversations = [{ id: 'busy', agentId: CLAUDE, status: 'running' }, { id: 'old', agentId: CLAUDE, status: 'idle' }, { id: 'other', agentId: 'codex', status: 'running' }]
  const host = openHost({
    claude: { configDirectory: '/c', official: { enabled: true }, suppliers: [supplier('a', 'OWN'), supplier('b', 'SHARED')], defaultSupplier: 'a' },
    codex: { suppliers: [supplier('c', 'SHARED')] },
  }, { conversations, tasks: [{ id: 'task', status: 'active' }] })
  host.keys.set('OWN', 'k').set('SHARED', 'k')
  expect(await host.registry.removalOf(CLAUDE)).toEqual({ running: 1, conversations: 2, tasks: 0 })
  await host.registry.removeCli(CLAUDE)
  expect([host.stopped, host.config('claude'), host.keys.has('OWN'), host.keys.has('SHARED')]).toEqual([['busy'], { configDirectory: '/c' }, false, true])
  const removed = await providersOf(host, CLAUDE)
  expect([removed.standing, removed.providers.map(({ id }) => id)]).toEqual(['removed', ['official']])
  // Its conversations go on naming the provider they were on.
  expect(host.config('directory').formerSuppliers).toEqual({ [CLAUDE]: { a: 'a', b: 'b' } })
  await host.registry.removeProvider('codex', 'c')
  expect(host.config('directory').formerSuppliers).toEqual({ [CLAUDE]: { a: 'a', b: 'b' }, codex: { c: 'c' } })
  await host.registry.turnCli(CLAUDE, true)
  expect((await providersOf(host, CLAUDE)).standing).toBeUndefined()
})

it('removes DeepSeek with its key and pauses the scheduled tasks, which only its conversations have', async () => {
  const host = openHost({ own: { reasoningEffort: 'max' }, offering: { defaultSupplier: 'gate' }, others: { providers: { gate: { apiKeyEnv: 'GATE' } } } }, {
    conversations: [{ id: 'busy', agentId: DEEPSEEK, status: 'needs-input' }], tasks: [{ id: 'on', status: 'active' }, { id: 'over', status: 'ended' }],
  })
  host.keys.set('GATE', 'k')
  expect(await host.registry.removalOf(DEEPSEEK)).toEqual({ running: 1, conversations: 1, tasks: 1 })
  await host.registry.removeCli(DEEPSEEK)
  expect([host.stopped, [...host.keys.keys()]]).toEqual([['busy', 'on false'], []])
  expect([host.config('own'), host.config('offering'), host.config('others')]).toEqual([{}, {}, { providers: {} }])
})

/** A folder with a command in it that answers as the CLIs do. */
function commandThat(says: { readonly claude?: string; readonly codex?: string } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-models-')))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const { claude = '{"loggedIn": true}', codex = 'Logged in using ChatGPT' } = says
  const command = join(root, 'launcher')
  writeFileSync(command, `#!/bin/sh
case "$*" in
  *--version) if [ -n "$CODEX_HOME" ]; then echo 'codex-cli 0.177.4'; else echo '2.1.360 (Claude Code)'; fi ;;
  *'auth status') [ "$REGION" = east ] && [ "$TEAM_TOKEN" = hush ] || exit 1; echo '${claude}' ;;
  *'login status') echo '${codex}' >&2 ;;
esac
`)
  chmodSync(command, 0o755)
  const directory = join(root, 'config')
  mkdirSync(directory)
  return { root, command, directory }
}
const RECLAUDE = 'reclaude'

it('adds organizations to reclaude: the folder reclaude has each in, no key, no account besides them', { timeout: 40_000 }, async () => {
  const { home, command, has, keeps } = fakeReclaude()
  has([{ org_id: 'CODE', device_id: 'dev-1' }, { org_id: 'AWAY', device_id: 'dev-2' }])
  const directory = keeps('dev-1', 'CODE')
  const place = { command }
  const host = openHost({ reclaude: { place } })
  expect(await host.registry.findOrganization(RECLAUDE, 'CODE')).toEqual({ kind: 'found', directory })
  expect(await host.registry.findOrganization(RECLAUDE, 'NONE')).toEqual({ kind: 'unknown' })
  await expect(host.registry.findOrganization('codex', 'CODE')).resolves.toEqual({ kind: 'unsure' })
  // Whatever was typed, it is kept where reclaude goes by.
  mkdirSync(join(home, 'mine'))
  const one = input({ way: 'organization', name: '', organization: 'CODE', directory: join(home, 'mine') })
  const id = idOf(await host.registry.save(RECLAUDE, undefined, one))
  expect(id).toMatch(/^organization-/)
  expect(host.config('reclaude').suppliers).toEqual([{
    id, label: 'CODE', organization: 'CODE', directory,
    models: [expect.objectContaining({ id: 'glm' }) as object],
  }])
  expect((await providersOf(host, RECLAUDE)).providers).toMatchObject([{ id, way: 'organization', organization: 'CODE', directory, address: '', key: { isStored: false } }])
  // One reclaude does not tell the folder of has the one that is filled in, which no other may have.
  const taken = { kind: 'refused', issues: [{ field: 'directory', fault: 'taken' }] }
  const away = { ...one, organization: 'AWAY' }
  const real = join(home, directory.slice(2))
  symlinkSync(real, join(home, 'link'))
  for (const same of [directory, `${real}/`, join(home, 'link')]) expect(await host.registry.save(RECLAUDE, undefined, { ...away, directory: same })).toEqual(taken)
  expect(await host.registry.save(RECLAUDE, undefined, { ...away, directory: join(home, 'none') })).toMatchObject({ issues: [{ field: 'directory', fault: 'not-found' }] })
  // The same folder again for the one that has it.
  idOf(await host.registry.save(RECLAUDE, id, { ...one, name: 'Work' }))
  await host.registry.change(RECLAUDE, providers => providers.order([id]))
  await host.registry.removeCli(RECLAUDE)
  expect(host.config('reclaude')).toEqual({})
  expect(existsSync(real)).toBe(true)
})

it('shows an organization in the folder reclaude has it in by now', { timeout: 40_000 }, async () => {
  const { command, has, keeps } = fakeReclaude()
  has([{ org_id: 'CODE', device_id: 'dev-new' }])
  const directory = keeps('dev-new', 'CODE')
  const host = openHost({ reclaude: { place: { command }, suppliers: [{ id: 'one', label: 'One', organization: 'CODE', directory: '~/old', models: [] }] } })
  const shown = async () => (await providersOf(host, RECLAUDE)).providers[0]?.directory
  expect(await shown()).toBe('~/old')
  await host.registry.findOrganization(RECLAUDE, 'CODE')
  expect(await shown()).toBe(directory)
})

it('sees whether an organization works, and tells why not before anything is started on it', { timeout: 40_000 }, async () => {
  const { home, command, has, keeps, calls, explains } = fakeReclaude()
  has([{ org_id: 'CODE', device_id: 'dev-1' }, { org_id: 'OUT', device_id: 'dev-2', revoked: true }])
  const directory = keeps('org-CODE', 'CODE')
  keeps('dev-2', 'OUT')
  const host = openHost({ reclaude: { place: { command } } })
  const check = (organization: string, at = directory) => host.registry.checkLaunch(RECLAUDE, undefined, input({ way: 'organization', organization, directory: at }))
  expect([await check('OUT'), await check('NONE'), await check('CODE', home)]).toEqual([{ kind: 'revoked' }, { kind: 'unknown' }, { kind: 'elsewhere' }])
  expect(calls().filter(call => !call.startsWith('status'))).toEqual([])
  expect(await check('CODE')).toEqual({ kind: 'runs', version: '2.1.360' })
  expect(calls().filter(call => !call.startsWith('status')).toSorted()).toEqual(['--org CODE cli --version', '--org CODE cli auth status'])
  has(undefined)
  explains('Usage: reclaude [options]')
  const again = join(home, 'again')
  copyFileSync(command, again)
  const old = openHost({ reclaude: { place: { command: again } } })
  expect(await old.registry.findOrganization(RECLAUDE, 'CODE')).toEqual({ kind: 'outdated' })
  expect(await openHost({ reclaude: { place: { command: join(home, 'none') } } }).registry.checkLaunch(RECLAUDE, undefined, input({ way: 'organization', organization: 'CODE', directory })))
    .toEqual({ kind: 'not-found' })
})

it('starts a command as it is filled in, and tells what it says of itself', { timeout: 30_000 }, async () => {
  const { root, command, directory } = commandThat()
  const host = openHost()
  const variables = [{ name: 'REGION', value: 'east', isStored: false }, { name: 'TEAM_TOKEN', value: 'hush', isStored: false }]
  const work = input({ way: 'command', name: 'Work', command, directory, variables })
  expect(await host.registry.checkLaunch(CLAUDE, undefined, work)).toEqual({ kind: 'runs', version: '2.1.360' })
  // The masked value stands for the stored one.
  const id = idOf(await host.registry.save(CLAUDE, undefined, work))
  const shown = (await providersOf(host, CLAUDE)).providers.find(provider => provider.id === id)
  expect(await host.registry.checkLaunch(CLAUDE, id, { ...work, variables: shown?.variables ?? [] })).toMatchObject({ kind: 'runs' })
  expect(await host.registry.checkLaunch(CLAUDE, undefined, { ...work, variables: [] })).toEqual({ kind: 'silent' })
  expect(await host.registry.checkLaunch('codex', undefined, work)).toEqual({ kind: 'runs', version: '0.177.4' })
  expect(await host.registry.checkLaunch(CLAUDE, undefined, { ...work, command: join(root, 'none') })).toEqual({ kind: 'not-found' })
  expect(await host.registry.checkLaunch(CLAUDE, undefined, { ...work, directory: join(root, 'none') }))
    .toEqual({ kind: 'refused', issues: [{ field: 'directory', fault: 'not-found' }] })
  const out = commandThat({ claude: '{"loggedIn": false}', codex: 'Not logged in' })
  const signedOut = { ...work, command: out.command, directory: out.directory }
  const signsIn = async (cliId: string) => {
    const said = await host.registry.checkLaunch(cliId, undefined, signedOut)
    return said.kind === 'signed-out' ? said.signIn : said.kind
  }
  expect(await signsIn(CLAUDE)).toBe(`env CLAUDE_CONFIG_DIR=${out.directory} ${out.command} auth login`)
  expect(await signsIn('codex')).toBe(`env CODEX_HOME=${out.directory} ${out.command} login`)
  const other = commandThat({ claude: `{"loggedIn": true, "configDirectory": "${root}"}` })
  expect(await host.registry.checkLaunch(CLAUDE, undefined, { ...work, command: other.command, directory: other.directory })).toEqual({ kind: 'elsewhere' })
})
