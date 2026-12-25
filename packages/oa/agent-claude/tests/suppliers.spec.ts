/** Configured connections: only a key's name is in the configuration, and the key is read each time it is needed. */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, relative } from 'node:path'
import { beforeEach, onTestFinished, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import type { KeyStore, PaseoAgent } from '@openatelier/agent-directory-paseo'
import { configuration, type Written } from '../../agent-directory-paseo/tests/configured.ts'
import { apply, Config } from '../src/index.ts'
import { checkCommand } from '../src/command-check.ts'
import { connectionsOf, type SupplierConfig } from '../src/suppliers.ts'

const fast = { id: 'fast', label: 'Fast', strengths: [{ id: 'low', label: 'Low' }] }
const relay: SupplierConfig = {
  id: 'relay', label: 'Relay', baseUrl: 'https://relay.example.invalid/api', credential: 'RELAY_KEY',
  models: [fast, { id: 'big', label: 'Big', description: 'Slow' }],
}

/** @param configs Connections as they are written.
 * @param keys Where their keys are stored.
 * @returns Them as the daemon takes them.
 */
const suppliersOf = (configs: readonly unknown[], keys: KeyStore) => connectionsOf(() => configs, keys).suppliers

/** @param configs Connections as they are written.
 * @returns What is wrong with each.
 */
const faultsOf = (configs: readonly unknown[], keys: KeyStore = noKeys) => suppliersOf(configs, keys).map(({ fault }) => fault)

beforeEach(() => {
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  onTestFinished(() => { warned.mockRestore() })
})

test('a connection offers its models and gives Claude Code the address and the key stored now', async () => {
  const stored = new Map([['RELAY_KEY', 'one']])
  const keys: KeyStore = {
    resolve: (name) => {
      const value = stored.get(name)
      return Promise.resolve(value === undefined ? undefined : { value })
    },
  }
  const [supplier] = suppliersOf([relay], keys)
  assert.ok(supplier)
  assert.deepEqual([supplier.id, supplier.label, supplier.defaultModelId, supplier.models], ['relay', 'Relay', 'fast', [
    { id: 'fast', label: 'Fast', description: '', strengths: [{ id: 'low', label: 'Low', description: '' }] },
    { id: 'big', label: 'Big', description: 'Slow', strengths: [] },
  ]])
  assert.deepEqual(await supplier.environment(), {
    ANTHROPIC_BASE_URL: relay.baseUrl, ANTHROPIC_AUTH_TOKEN: 'one', ANTHROPIC_MODEL: 'fast', ANTHROPIC_DEFAULT_OPUS_MODEL: 'fast', ANTHROPIC_DEFAULT_SONNET_MODEL: 'fast',
    ANTHROPIC_DEFAULT_FABLE_MODEL: 'fast', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'fast',
  })
  stored.set('RELAY_KEY', 'two')
  assert.equal((await supplier.environment())?.['ANTHROPIC_AUTH_TOKEN'], 'two')
  stored.set('RELAY_KEY', '  ')
  assert.equal(await supplier.environment(), undefined)
  stored.clear()
  assert.equal(await supplier.environment(), undefined)
})

test('a connection that cannot be told apart, reached or used is set aside alone', () => {
  const { credential: _credential, ...keyless } = relay
  const other = { ...relay, id: 'other' }
  for (const broken of [
    { ...relay, id: 'official' }, other, { ...relay, baseUrl: 'relay' }, { ...relay, models: [] }, { ...relay, credential: 'not a name' }, keyless,
    { ...keyless, launch: { command: '/bin/sh' } }, { ...relay, models: [{ id: 'fast' }] }, null, 'relay',
  ]) {
    const [good, bad] = suppliersOf([other, broken], noKeys)
    assert.deepEqual([good?.id, good?.fault, typeof bad?.fault, bad?.models], ['other', undefined, 'string', []], JSON.stringify(broken))
    assert.notEqual(bad?.id, 'other')
  }
})

test('the configuration starts with no connection, and takes any so that each is checked on its own', () => {
  const { suppliers, official, defaultSupplier } = Config({})
  assert.deepEqual([suppliers.get(), official.get(), defaultSupplier.get()], [[], { environment: [] }, undefined])
  assert.deepEqual(Config({ suppliers: [relay, 'broken'] }).suppliers.get(), [relay, 'broken'])
})

const noKeys: KeyStore = { resolve: () => Promise.resolve(undefined) }

/** A directory with a command that answers as a launcher of Claude Code does.
 * @param answers What it prints for the version and for the account.
 */
function launcher(answers: { version?: string; status?: string | ((root: string) => string) } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-launcher-')))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const { version = '2.1.360 (Claude Code)', status = '{"loggedIn": true, "email": "someone@example.invalid"}' } = answers
  const command = join(root, "it's a launcher")
  writeFileSync(command, `#!/bin/sh
[ "$1 $2 $3" = "--org 7 cli" ] && [ -n "$USER" ] && [ "$CLAUDE_CONFIG_DIR" = '${root}/config' ] || exit 9
shift 3
case "$1" in --version) echo '${version}';; auth) echo 'Syncing {1}'; echo '${typeof status === 'string' ? status : status(root)}'; echo '{done}'; exit 1;; esac
`)
  chmodSync(command, 0o755)
  const configDirectory = join(root, 'config')
  mkdirSync(configDirectory)
  const config: SupplierConfig = {
    id: 'work', label: 'Work', models: [{ id: 'opus', label: 'Opus' }],
    launch: { command, arguments: ['--org', '7', 'cli'], configDirectory },
  }
  return { root, command, configDirectory, config, check: () => checkCommand('work', [command, '--org', '7', 'cli'], { USER: userInfo().username, CLAUDE_CONFIG_DIR: configDirectory }, configDirectory) }
}

test('a connection with a command of its own brings the command, its directory and what it says of itself', async () => {
  const { command, configDirectory, config, check } = launcher()
  const [supplier] = suppliersOf([config], noKeys)
  assert.deepEqual([supplier?.command, supplier?.places], [[command, '--org', '7', 'cli'], { CLAUDE_CONFIG_DIR: configDirectory }])
  assert.deepEqual(await supplier?.environment(), { USER: userInfo().username, CLAUDE_CONFIG_DIR: configDirectory })
  assert.deepEqual(await check(), { version: '2.1.360' })
  assert.equal(await supplier?.refusalIn?.('/anywhere'), undefined)
  const refusal = async () => {
    const refused = await supplier?.refusalIn?.('/anywhere')
    return refused !== undefined && 'reason' in refused ? refused.reason : ''
  }
  rmSync(configDirectory, { recursive: true })
  assert.match(await refusal(), /directory of this model provider is gone/u)
  chmodSync(command, 0o600)
  assert.match(await refusal(), /cannot be run/u)
  assert.deepEqual(await check(), { problem: 'command-failed' })
})

// Each command is a new file, which macOS looks at before its first start.
test('a command that is signed out, or never gets to Claude Code, is told apart', { timeout: 20_000 }, async () => {
  const checked = (answers: Parameters<typeof launcher>[0]) => launcher(answers).check()
  assert.deepEqual(await checked({ status: '{"loggedIn": false}' }), { version: '2.1.360', problem: 'signed-out' })
  assert.deepEqual(await checked({ status: 'device key not found' }), { version: '2.1.360', problem: 'command-failed' })
  assert.deepEqual(await checked({ version: 'launcher 1.0' }), { problem: 'command-failed' })
  assert.deepEqual(await checked({ status: '{\n  "loggedIn": true,\n  "org": {"id": 7}\n}' }), { version: '2.1.360' })
})

test('a command that uses another directory than the configured one is told apart, and the log names neither', { timeout: 40_000 }, async () => {
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  onTestFinished(() => { warned.mockRestore() })
  const using = async (directory: (root: string) => string) => {
    const { root, check } = launcher({ status: place => JSON.stringify({ loggedIn: true, configDirectory: directory(place) }) })
    symlinkSync(join(root, 'config'), join(root, 'link'))
    return check()
  }
  assert.deepEqual(await using(root => join(root, 'link')), { version: '2.1.360' })
  assert.equal(warned.mock.calls.length, 0)
  const elsewhere = launcher({ status: JSON.stringify({ loggedIn: true, configDirectory: '/accounts/8' }) })
  // It is asked again and again, and the log told once.
  for (let time = 0; time < 2; time++) {
    assert.deepEqual(await elsewhere.check(), { version: '2.1.360', problem: 'directory-mismatch' })
  }
  assert.equal(warned.mock.calls.length, 1)
  assert.equal(warned.mock.calls[0]?.[0], 'Connection work is configured with another configuration directory than its command uses')
})

test('a command or directory that is not there, or a second way to connect, sets the connection aside and is named', () => {
  const { root, command, configDirectory, config } = launcher()
  const withLaunch = (launch: Partial<NonNullable<SupplierConfig['launch']>>) => [{ ...config, launch: { command, configDirectory, ...launch } }]
  for (const [configs, words] of [
    [withLaunch({ command: 'launcher' }), /absolute path of a command that can be run/u],
    [withLaunch({ command: join(root, 'missing') }), /can be run/u], [withLaunch({ command: root }), /can be run/u],
    [withLaunch({ configDirectory: 'config' }), /existing configuration directory/u],
    [withLaunch({ configDirectory: join(root, 'none') }), /existing/u], [withLaunch({ configDirectory: command }), /existing/u],
    [[{ ...config, baseUrl: 'https://relay.example.invalid' }], /both a command and an address/u],
  ] as const) {
    assert.match(faultsOf(configs)[0] ?? '', words)
  }
})

test('the models Claude Code picks by family, the level it starts with and the tools it may not use come from the configuration', async () => {
  const aliases = { opus: 'big', sonnet: 'big', haiku: 'fast', subagent: 'fast' }
  const config = { ...relay, aliases, disallowedTools: ['WebSearch', 'WebFetch'], models: [{ ...fast, defaultStrength: 'low' }] }
  const [supplier] = suppliersOf([config], { resolve: () => Promise.resolve({ value: 'k' }) })
  assert.deepEqual(await supplier?.environment(), {
    ANTHROPIC_BASE_URL: relay.baseUrl, ANTHROPIC_AUTH_TOKEN: 'k', ANTHROPIC_MODEL: 'fast', ANTHROPIC_DEFAULT_OPUS_MODEL: 'big', ANTHROPIC_DEFAULT_SONNET_MODEL: 'big',
    ANTHROPIC_DEFAULT_FABLE_MODEL: 'fast', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'fast', CLAUDE_CODE_SUBAGENT_MODEL: 'fast',
  })
  assert.equal(supplier?.models[0]?.defaultStrengthId, 'low')
  assert.match(faultsOf([{ ...config, models: [{ ...fast, defaultStrength: 'high' }] }])[0] ?? '', /no level high for its model fast/u)
  const agent = registered({ suppliers: [config] })
  const argumentsOn = (supplierId: string) => agent.launchArguments?.({
    cwd: '/w', supplierId: brandString<SupplierId>(supplierId), plugins: [], directories: [], fallbackModelIds: [],
  })
  assert.deepEqual([argumentsOn('relay'), argumentsOn('official')], [['--disallowedTools=WebSearch', '--disallowedTools=WebFetch'], []])
})

/** @param config The deployment's settings.
 * @returns The agent the module registers.
 */
function registered({ configDirectory, ...written }: Written & { configDirectory?: string }): PaseoAgent {
  let agent: PaseoAgent | undefined
  const { ctx, config } = configuration<SupplierConfig>(written)
  apply({
    ...ctx, oaPaseoAgents: { register: (given: PaseoAgent) => { agent = given; return () => {} } }, credentials: noKeys,
    effect: (register: () => void) => { register() },
  } as never, { ...config, ...(configDirectory === undefined ? {} : { configDirectory }) })
  assert.ok(agent)
  return agent
}

test('the connection a new Session starts on is the configured one, also while it is not there', () => {
  assert.equal(registered({ suppliers: [relay] }).defaultSupplierId, undefined)
  assert.equal(registered({ suppliers: [relay], defaultSupplier: 'relay' }).defaultSupplierId, 'relay')
  assert.equal(registered({ suppliers: [relay], defaultSupplier: 'official' }).defaultSupplierId, 'official')
  // Another one would run on another account unnoticed.
  assert.equal(registered({ suppliers: [relay], defaultSupplier: 'gone' }).defaultSupplierId, 'gone')
})

test('agents and settings are read where the connection\'s own command keeps them', async () => {
  const { root, configDirectory, config } = launcher()
  const own = join(root, 'own')
  mkdirSync(join(configDirectory, 'agents'), { recursive: true })
  mkdirSync(own)
  writeFileSync(join(configDirectory, 'settings.json'), '{')
  writeFileSync(join(configDirectory, 'agents', 'writer.md'), '---\nname: writer\ndescription: Writes\n---\n')
  const agent = registered({ configDirectory: own, suppliers: [config, relay] })
  const personasOn = async (id: string) => (await agent.personasIn?.(undefined, brandString<SupplierId>(id)))?.map(persona => persona.id)
  assert.deepEqual([await personasOn('work'), await personasOn('relay')], [['writer'], []])
  assert.deepEqual((await agent.settingsProblems?.(undefined))?.map(({ path }) => path), [join(configDirectory, 'settings.json')])
})

test('a command takes the variables of its connection, a secret one from the store, and paths from the home directory', async () => {
  const { config, command, configDirectory } = launcher()
  const environment = [{ name: 'REGION', value: 'east' }, { name: 'TEAM_TOKEN', credential: 'TEAM' }]
  assert.equal(await suppliersOf([{ ...config, environment }], noKeys)[0]?.environment(), undefined)
  const [supplier] = suppliersOf([{ ...config, environment }], { resolve: () => Promise.resolve({ value: 'secret' }) })
  assert.deepEqual(await supplier?.environment(), {
    USER: userInfo().username, CLAUDE_CONFIG_DIR: configDirectory, REGION: 'east', TEAM_TOKEN: 'secret',
  })
  const directoryTwice = [{ name: 'CLAUDE_CONFIG_DIR', value: '/elsewhere' }]
  assert.match(faultsOf([{ ...config, environment: directoryTwice }])[0] ?? '', /directory as a variable/u)
  const fromHome = [{ ...config, launch: { command, configDirectory: `~/${relative(homedir(), configDirectory)}` } }]
  assert.equal((await suppliersOf(fromHome, noKeys)[0]?.environment())?.CLAUDE_CONFIG_DIR, configDirectory)
})

test('Claude Code is told how much a model holds that is not one of its own', async () => {
  const models = [{ ...fast, contextWindow: 1_000_000 }, relay.models[1]!, { id: 'claude-opus-5-6', label: 'Opus', contextWindow: 200_000 }]
  const [supplier] = suppliersOf([{ ...relay, models }], { resolve: () => Promise.resolve({ value: 'k' }) })
  const windowOn = async (model?: string) => (await supplier?.environment(model))?.['CLAUDE_CODE_MAX_CONTEXT_TOKENS']
  assert.deepEqual([await windowOn(), await windowOn('big'), await windowOn('claude-opus-5-6')], ['1000000', undefined, undefined])
  assert.equal(supplier?.models[0]?.contextWindow, 1_000_000)
})

test('the families Claude Code names get a model the endpoint has', async () => {
  const keys: KeyStore = { resolve: () => Promise.resolve({ value: 'k' }) }
  const familiesOf = async (config: SupplierConfig) => {
    const found = await suppliersOf([config], keys)[0]?.environment() ?? {}
    return ['OPUS', 'SONNET', 'HAIKU'].map(family => found[`ANTHROPIC_DEFAULT_${family}_MODEL`])
  }
  assert.deepEqual(await familiesOf(relay), ['fast', 'fast', 'fast'])
  assert.deepEqual(await familiesOf({ ...relay, fallbackModel: 'big', aliases: { haiku: 'fast' } }), ['big', 'big', 'fast'])
  const own = [{ id: 'claude-opus-5-6', label: 'Opus' }, { id: 'claude-haiku-5-5', label: 'Haiku' }]
  assert.deepEqual(await familiesOf({ ...relay, models: own }), ['claude-opus-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'])
})

test('an endpoint takes its key where it wants it, beside the variables the user gave', async () => {
  const environment = [{ name: 'API_TIMEOUT_MS', value: '600000' }, { name: 'ANTHROPIC_BASE_URL', value: 'https://elsewhere.example.invalid' }]
  const [supplier] = suppliersOf([{ ...relay, keyVariable: 'ANTHROPIC_API_KEY', environment }], { resolve: () => Promise.resolve({ value: 'k' }) })
  const given = await supplier?.environment()
  assert.deepEqual(
    ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'API_TIMEOUT_MS', 'ANTHROPIC_BASE_URL'].map(name => given?.[name]), ['k', undefined, '600000', relay.baseUrl],
  )
})

test('the settings of a connection go with its start, and those of the own account with that; the mode stays the conversation\'s', async () => {
  const settings = '{"permissions":{"defaultMode":"plan","allow":["Read"]},"cleanupPeriodDays":9}'
  const agent = registered({
    suppliers: [{ ...relay, settings }, { ...relay, id: 'plain', settings: '{"permissions":{"defaultMode":"plan"}}' }],
    official: { settings: '{"outputStyle":"x"}', environment: [{ name: 'REGION', value: 'east' }] },
  })
  const settingsOn = (id: string) => agent.launchSettings?.(brandString<SupplierId>(id))
  assert.deepEqual([settingsOn('relay'), settingsOn('plain'), settingsOn('official')], ['{"cleanupPeriodDays":9,"permissions":{"allow":["Read"]}}', undefined, '{"outputStyle":"x"}'])
  assert.deepEqual(await agent.ownAccount?.environment?.(), { REGION: 'east' })
  assert.match(faultsOf([{ ...relay, settings: '[]' }])[0] ?? '', /no JSON object/u)
})

test('what is said of Claude Code on this computer holds for every connection, and a connection has the last word', async () => {
  const { command, configDirectory, config } = launcher()
  const agent = registered({
    suppliers: [relay, config], place: { command, directory: configDirectory, environment: [{ name: 'HTTPS_PROXY', value: 'http://127.0.0.1:7890' }] },
  })
  assert.deepEqual([agent.place?.command, agent.place?.places, await agent.place?.environment()], [
    command, { CLAUDE_CONFIG_DIR: configDirectory }, { HTTPS_PROXY: 'http://127.0.0.1:7890' },
  ])
  assert.deepEqual(agent.signIn, { command, arguments: ['auth', 'login'], places: { CLAUDE_CONFIG_DIR: configDirectory } })
  assert.equal(registered({}).signIn?.command, 'claude')
})
