/** Configured connections: only a key's name is in the configuration, and the key is read each time it is needed. */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { apply, Config } from '../src/index.ts'
import { type KeyStore, type SupplierConfig, suppliersOf } from '../src/suppliers.ts'

const relay: SupplierConfig = {
  id: 'relay', label: 'Relay', baseUrl: 'https://relay.example.invalid/api', credential: 'RELAY_KEY',
  models: [{ id: 'fast', label: 'Fast', strengths: [{ id: 'low', label: 'Low' }] }, { id: 'big', label: 'Big', description: 'Slow' }],
}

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
  assert.deepEqual(await supplier.environment(), { ANTHROPIC_BASE_URL: relay.baseUrl, ANTHROPIC_AUTH_TOKEN: 'one' })
  stored.set('RELAY_KEY', 'two')
  assert.equal((await supplier.environment())?.['ANTHROPIC_AUTH_TOKEN'], 'two')
  stored.clear()
  assert.equal(await supplier.environment(), undefined)
})

test('a connection that could not be told apart, reached or used fails the load', () => {
  const keys: KeyStore = { resolve: () => Promise.resolve(undefined) }
  for (const configs of [[{ ...relay, id: 'official' }], [relay, relay], [{ ...relay, baseUrl: 'relay' }], [{ ...relay, models: [] }]]) {
    assert.throws(() => suppliersOf(configs, keys), TypeError)
  }
  assert.throws(() => suppliersOf([{ ...relay, credential: 'not a name' }], keys))
})

test('the configuration names each field a connection needs', () => {
  assert.deepEqual(Config({}), { suppliers: [] })
  assert.equal(Config({ suppliers: [relay] }).suppliers?.[0]?.credential, 'RELAY_KEY')
  const { credential: _credential, ...keyless } = relay
  assert.throws(() => suppliersOf(Config({ suppliers: [keyless] }).suppliers ?? [], noKeys), TypeError)
  assert.throws(() => Config({ suppliers: [{ ...keyless, launch: { command: '/bin/sh' } }] } as never))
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
  return { root, command, configDirectory, config }
}

test('a connection with a command of its own brings the command, its directory and what it says of itself', async () => {
  const { command, configDirectory, config } = launcher()
  const [supplier] = suppliersOf([config], noKeys)
  assert.deepEqual([supplier?.command, supplier?.places], [[command, '--org', '7', 'cli'], { CLAUDE_CONFIG_DIR: configDirectory }])
  assert.deepEqual(await supplier?.environment(), { USER: userInfo().username, CLAUDE_CONFIG_DIR: configDirectory })
  assert.deepEqual(await supplier?.check?.(), { version: '2.1.360' })
  assert.equal(await supplier?.refusalIn?.('/anywhere'), undefined)
  rmSync(configDirectory, { recursive: true })
  assert.match(await supplier?.refusalIn?.('/anywhere') ?? '', /directory of this model provider is gone/u)
  chmodSync(command, 0o600)
  assert.match(await supplier?.refusalIn?.('/anywhere') ?? '', /cannot be run/u)
  assert.deepEqual(await supplier?.check?.(), { problem: 'command-failed' })
})

test('a command that is signed out, or never gets to Claude Code, is told apart', async () => {
  const checked = async (answers: Parameters<typeof launcher>[0]) => suppliersOf([launcher(answers).config], noKeys)[0]?.check?.()
  assert.deepEqual(await checked({ status: '{"loggedIn": false}' }), { version: '2.1.360', problem: 'signed-out' })
  assert.deepEqual(await checked({ status: 'device key not found' }), { version: '2.1.360', problem: 'command-failed' })
  assert.deepEqual(await checked({ version: 'launcher 1.0' }), { problem: 'command-failed' })
  assert.deepEqual(await checked({ status: '{\n  "loggedIn": true,\n  "org": {"id": 7}\n}' }), { version: '2.1.360' })
})

test('a command that uses another directory than the configured one is told apart, and only the log names the two', async () => {
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  onTestFinished(() => { warned.mockRestore() })
  const using = async (directory: (root: string) => string) => {
    const { root, config } = launcher({ status: place => JSON.stringify({ loggedIn: true, configDirectory: directory(place) }) })
    symlinkSync(join(root, 'config'), join(root, 'link'))
    return suppliersOf([config], noKeys)[0]?.check?.()
  }
  assert.deepEqual(await using(root => join(root, 'link')), { version: '2.1.360' })
  assert.equal(warned.mock.calls.length, 0)
  const { root, config } = launcher({ status: JSON.stringify({ loggedIn: true, configDirectory: '/accounts/8' }) })
  const [elsewhere] = suppliersOf([config], noKeys)
  // It is asked again and again, and the log told once.
  for (let time = 0; time < 2; time++) {
    assert.deepEqual(await elsewhere?.check?.(), { version: '2.1.360', problem: 'directory-mismatch' })
  }
  assert.equal(warned.mock.calls.length, 1)
  assert.ok(String(warned.mock.calls[0]?.[0]).includes(root))
  assert.match(String(warned.mock.calls[0]?.[0]), /work is configured with .*config, but its command uses \/accounts\/8/u)
})

test('a command or directory that is not there, or a second way to connect, fails the load and is named', () => {
  const { root, command, configDirectory, config } = launcher()
  const withLaunch = (launch: Partial<NonNullable<SupplierConfig['launch']>>) => [{ ...config, launch: { command, configDirectory, ...launch } }]
  for (const [configs, words] of [
    [withLaunch({ command: 'launcher' }), /absolute path of a command that can be run: launcher/u],
    [withLaunch({ command: join(root, 'missing') }), /missing/u], [withLaunch({ command: root }), /can be run/u],
    [withLaunch({ configDirectory: 'config' }), /existing configuration directory/u],
    [withLaunch({ configDirectory: join(root, 'none') }), /none/u], [withLaunch({ configDirectory: command }), /existing/u],
    [[{ ...config, baseUrl: 'https://relay.example.invalid' }], /both a command and an address/u],
  ] as const) {
    assert.throws(() => suppliersOf(configs, noKeys), words)
  }
})

test('the models Claude Code picks by family, the level it starts with and the tools it may not use come from the configuration', async () => {
  const aliases = { opus: 'big', sonnet: 'big', haiku: 'fast', subagent: 'fast' }
  const [model] = relay.models
  const config = { ...relay, aliases, disallowedTools: ['WebSearch', 'WebFetch'], models: [{ ...model!, defaultStrength: 'low' }] }
  const [supplier] = suppliersOf([config], { resolve: () => Promise.resolve({ value: 'k' }) })
  assert.deepEqual(await supplier?.environment(), {
    ANTHROPIC_BASE_URL: relay.baseUrl, ANTHROPIC_AUTH_TOKEN: 'k', ANTHROPIC_DEFAULT_OPUS_MODEL: 'big', ANTHROPIC_DEFAULT_SONNET_MODEL: 'big',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'fast', CLAUDE_CODE_SUBAGENT_MODEL: 'fast',
  })
  assert.equal(supplier?.models[0]?.defaultStrengthId, 'low')
  assert.throws(() => suppliersOf([{ ...config, models: [{ ...model!, defaultStrength: 'high' }] }], noKeys), /no level high for its model fast/u)
  const agent = registered({ suppliers: [config] })
  const argumentsOn = (supplierId: string) => agent.launchArguments?.({
    cwd: '/w', supplierId: brandString<SupplierId>(supplierId), layers: [], plugins: [], directories: [], fallbackModelIds: [],
  })
  assert.deepEqual([argumentsOn('relay'), argumentsOn('official')], [['--disallowedTools=WebSearch', '--disallowedTools=WebFetch'], []])
})

/** @param config The deployment's settings.
 * @returns The agent the module registers.
 */
function registered(config: Config): PaseoAgent {
  let agent: PaseoAgent | undefined
  apply({
    oaPaseoAgents: { register: (given) => { agent = given; return () => {} } }, credentials: noKeys, effect: (register) => { register() },
  }, config)
  assert.ok(agent)
  return agent
}

test('the connection a new Session starts on is one of the configured ones or the own account', () => {
  assert.equal(registered({ suppliers: [relay] }).defaultSupplierId, undefined)
  assert.equal(registered({ suppliers: [relay], defaultSupplier: 'relay' }).defaultSupplierId, 'relay')
  assert.equal(registered({ suppliers: [relay], defaultSupplier: 'official' }).defaultSupplierId, 'official')
  assert.throws(() => registered({ suppliers: [relay], defaultSupplier: 'gone' }), /default connection .* gone/u)
})

test('trust, agents and settings are read where the connection\'s own command keeps them', async () => {
  const { root, configDirectory, config } = launcher()
  const own = join(root, 'own')
  mkdirSync(join(configDirectory, 'agents'), { recursive: true })
  mkdirSync(own)
  const trusting = (path: string) => JSON.stringify({ projects: { [path]: { hasTrustDialogAccepted: true } } })
  writeFileSync(join(own, '.claude.json'), trusting('/own'))
  writeFileSync(join(configDirectory, '.claude.json'), trusting('/work'))
  writeFileSync(join(configDirectory, 'settings.json'), '{')
  writeFileSync(join(configDirectory, 'agents', 'writer.md'), '---\nname: writer\ndescription: Writes\n---\n')
  const agent = registered({ configDirectory: own, suppliers: [config, relay] })
  const trustedOn = async (id?: string) => {
    const report = await agent.inspectDirectory?.(root, id === undefined ? id : brandString<SupplierId>(id))
    return report?.trusted
  }
  assert.deepEqual(await trustedOn('work'), ['/work'])
  for (const id of [undefined, 'official', 'relay']) assert.deepEqual(await trustedOn(id), ['/own'])
  const personasOn = async (id: string) => (await agent.personasIn?.(undefined, brandString<SupplierId>(id)))?.map(persona => persona.id)
  assert.deepEqual([await personasOn('work'), await personasOn('relay')], [['writer'], []])
  assert.deepEqual((await agent.settingsProblems?.(undefined))?.map(({ path }) => path), [join(configDirectory, 'settings.json')])
})
