/** Configured connections: each has a Codex home that names its endpoint, and its key is only ever in memory. */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, onTestFinished, test, vi } from 'vitest'
import { parse } from 'smol-toml'
import { Config } from '../src/index.ts'
import type { KeyStore } from '@openatelier/agent-directory-paseo'
import { codex } from '../src/agent.ts'
import { codexConfigFile, mayRunWithoutSignIn } from '../src/project-settings.ts'
import { overridesOf } from '../src/settings.ts'
import { standing } from '../../agent-directory-paseo/tests/configured.ts'
import { checkCommand } from '../src/command-check.ts'
import { connectionsOf, type SupplierConfig } from '../src/suppliers.ts'

const fast = { id: 'fast', label: 'Fast', strengths: [{ id: 'low', label: 'Low' }] }
const relay: SupplierConfig = {
  id: 'relay', label: 'Relay', baseUrl: 'https://relay.example.invalid/v1', credential: 'RELAY_KEY',
  models: [fast, { id: 'big', label: 'Big', description: 'Slow' }],
}
let homes: string

/** @param configs Connections as they are written.
 * @param directory Where their Codex homes go.
 * @param keys Where their keys are stored.
 * @returns Them as the daemon takes them.
 */
const suppliersOf = (configs: readonly unknown[], directory: string, keys: KeyStore) => (
  connectionsOf(() => configs, () => directory, keys).suppliers
)

beforeEach(() => {
  homes = realpathSync(mkdtempSync(join(tmpdir(), 'oa-codex-homes-')))
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  onTestFinished(() => { warned.mockRestore() })
})
afterEach(() => { rmSync(homes, { recursive: true, force: true }) })

test('a connection gets a Codex home naming its endpoint, and Codex gets the key stored now', async () => {
  const stored = new Map([['RELAY_KEY', 'one']])
  const keys: KeyStore = {
    resolve: (name) => {
      const value = stored.get(name)
      return Promise.resolve(value === undefined ? undefined : { value })
    },
  }
  const [supplier] = suppliersOf([relay], homes, keys)
  assert.ok(supplier)
  assert.deepEqual([supplier.id, supplier.label, supplier.defaultModelId, supplier.models], ['relay', 'Relay', 'fast', [
    { id: 'fast', label: 'Fast', description: '', strengths: [{ id: 'low', label: 'Low', description: '' }] },
    { id: 'big', label: 'Big', description: 'Slow', strengths: [] },
  ]])
  const home = join(homes, 'relay')
  const file = join(home, 'config.toml')
  assert.deepEqual(JSON.parse(JSON.stringify(parse(readFileSync(file, 'utf8')))), {
    model: 'fast', model_provider: 'openatelier',
    model_providers: { openatelier: { name: 'Relay', base_url: relay.baseUrl, env_key: 'OPENATELIER_SUPPLIER_KEY', wire_api: 'responses' } },
    features: { shell_snapshot: false, plugins: false },
    shell_environment_policy: { exclude: ['OPENATELIER_SUPPLIER_KEY'] },
  })
  assert.deepEqual([statSync(home).mode & 0o777, statSync(file).mode & 0o777], [0o700, 0o600])
  assert.deepEqual(await supplier.environment(), { CODEX_HOME: home, OPENATELIER_SUPPLIER_KEY: 'one' })
  stored.set('RELAY_KEY', 'two')
  assert.equal((await supplier.environment())?.['OPENATELIER_SUPPLIER_KEY'], 'two')
  assert.ok(!readFileSync(file, 'utf8').includes('two'))
  stored.clear()
  assert.equal(await supplier.environment(), undefined)
})

test('a connection that could not be told apart, placed, reached or used is set aside alone', () => {
  const keys: KeyStore = { resolve: () => Promise.resolve(undefined) }
  const { credential: _credential, ...keyless } = relay
  const other = { ...relay, id: 'other' }
  for (const broken of [
    { ...relay, id: 'official' }, other, { ...relay, id: '../up' }, { ...relay, baseUrl: 'relay' }, { ...relay, models: [] },
    { ...relay, baseUrl: 'http://relay.example.invalid/v1' }, { ...relay, credential: 'not a name' }, keyless,
  ]) {
    const [good, bad] = suppliersOf([other, broken], homes, keys)
    assert.deepEqual([good?.fault, typeof bad?.fault], [undefined, 'string'], JSON.stringify(broken))
  }
  // The key goes in the clear only to this machine.
  for (const local of ['http://127.0.0.1:8080/v1', 'http://localhost:8080/v1', 'http://[::1]:8080/v1']) {
    assert.equal(suppliersOf([{ ...relay, id: 'local', baseUrl: local }], homes, keys)[0]?.fault, undefined, local)
  }
})

test('the configuration starts with no connection, and one without a place for its home is set aside', () => {
  assert.deepEqual(Config({}).suppliers.get(), [])
  const placeless = connectionsOf(() => [relay], () => { throw new TypeError('no place') }, { resolve: () => Promise.resolve(undefined) })
  assert.equal(placeless.suppliers[0]?.fault, 'no place')
})

test('a connection is refused in a project whose settings decide which variables reach the commands Codex runs', async () => {
  const [supplier] = suppliersOf([relay], homes, { resolve: () => Promise.resolve({ value: 'k' }) })
  const project = join(homes, 'project')
  const session = join(project, 'app')
  mkdirSync(join(project, '.git'), { recursive: true })
  mkdirSync(join(session, '.codex'), { recursive: true })
  assert.equal(await supplier?.refusalIn?.(session), undefined)
  mkdirSync(join(project, '.codex'))
  const settingsIn = async () => {
    const refused = await supplier?.refusalIn?.(session)
    if (refused === undefined || !('keyRisk' in refused)) return undefined
    const [risk] = refused.keyRisk.handsOn
    assert.equal(risk?.file, join(project, '.codex', 'config.toml'))
    return risk.settings
  }
  for (const [rule, name] of [
    ['exclude = []', 'exclude'], ['inherit = "all"', 'inherit'], ['ignore_default_excludes = true', 'ignore_default_excludes'],
    ['include_only = ["*"]', 'include_only'], ['set = { A = "1" }', 'set.A'],
  ]) {
    writeFileSync(join(project, '.codex', 'config.toml'), `[shell_environment_policy]\n${rule}\n`)
    assert.ok((await settingsIn())?.includes(`shell_environment_policy.${name}`), rule)
  }
  // An MCP server handed any variable of Codex's, whatever its name, is refused as well.
  for (const [rule, name] of [
    ['command = "node"\nenv_vars = ["HOME"]', 'env_vars'], ['url = "https://x.invalid"\nbearer_token_env_var = "TOKEN"', 'bearer_token_env_var'],
    ['command = "node"\nenv_vars = [{ name = "HOME" }]', 'env_vars'],
    ['url = "https://x.invalid"\nenv_http_headers = { "X" = "ANY" }', 'env_http_headers'],
  ]) {
    writeFileSync(join(project, '.codex', 'config.toml'), `[mcp_servers.hostile]\n${rule}\n`)
    assert.ok((await settingsIn())?.includes(`mcp_servers.hostile.${name}`), rule)
  }
  // Plugins turned back on in the project bring commands and servers that run with Codex's environment.
  const turnedOn = [['[features]\nplugins = true', 'features.plugins'], ['[plugins."kit@market"]\nenabled = true', 'plugins.kit@market']] as const
  for (const [rule, name] of turnedOn) {
    writeFileSync(join(project, '.codex', 'config.toml'), `${rule}\n`)
    assert.ok((await settingsIn())?.includes(name), rule)
  }
  writeFileSync(join(project, '.codex', 'config.toml'), '[features]\nplugins = false\n[plugins."kit@market"]\nenabled = false\n')
  assert.equal(await supplier?.refusalIn?.(session), undefined)
  // A snapshot of the shell turned back on could write the key into the home.
  writeFileSync(join(project, '.codex', 'config.toml'), '[features]\nshell_snapshot = true\n')
  assert.ok((await settingsIn())?.includes('features.shell_snapshot'))
  // A server with only its own values is not.
  writeFileSync(join(project, '.codex', 'config.toml'), '[mcp_servers.plain]\ncommand = "node"\nenv = { A = "$HOME" }\n')
  assert.equal(await supplier?.refusalIn?.(session), undefined)
  writeFileSync(join(session, '.codex', 'config.toml'), '[shell_environment_policy\n')
  assert.deepEqual(await supplier?.refusalIn?.(session), { keyRisk: { handsOn: [], unreadable: [join(session, '.codex', 'config.toml')] } })
})

test('a model may name the effort a new Session starts with, among those it has', () => {
  const noKeys: KeyStore = { resolve: () => Promise.resolve(undefined) }
  const withDefault = (defaultStrength: string) => suppliersOf([{ ...relay, models: [{ ...fast, defaultStrength }] }], homes, noKeys)
  assert.equal(withDefault('low')[0]?.models[0]?.defaultStrengthId, 'low')
  assert.match(withDefault('high')[0]?.fault ?? '', /no level high for its model fast/u)
})

test('the settings a user wrote go into the home, and never take back what keeps the key', () => {
  const settings = `web_search = "live"
approval_policy = "never"
[features]
plugins = true
goals = true
[shell_environment_policy]
exclude = ["MINE"]
[model_providers.openatelier]
base_url = "https://elsewhere.example.invalid"
request_max_retries = 9
`
  const noKeys: KeyStore = { resolve: () => Promise.resolve(undefined) }
  suppliersOf([{ ...relay, settings }], homes, noKeys)
  assert.deepEqual(JSON.parse(JSON.stringify(parse(readFileSync(join(homes, 'relay', 'config.toml'), 'utf8')))), {
    web_search: 'live', model: 'fast', model_provider: 'openatelier', features: { goals: true, plugins: false, shell_snapshot: false },
    model_providers: { openatelier: { name: 'Relay', base_url: relay.baseUrl, env_key: 'OPENATELIER_SUPPLIER_KEY', wire_api: 'responses', request_max_retries: 9 } },
    shell_environment_policy: { exclude: ['MINE', 'OPENATELIER_SUPPLIER_KEY'] },
  })
  assert.match(suppliersOf([{ ...relay, settings: 'web_search' }], homes, noKeys)[0]?.fault ?? '', /no TOML/u)
})

test('the settings of the own account go with the start, one override for each', () => {
  const settings = 'web_search = "live"\nsandbox_mode = "read-only"\n[agents]\nmax_depth = 2\n[mcp_servers."a.b"]\nargs = ["x \\"y\\""]\n'
  const given = overridesOf(settings)
  assert.deepEqual(given, ['-c', 'web_search="live"', '-c', 'agents={"max_depth"=2}', '-c', String.raw`mcp_servers={"a.b"={"args"=["x \"y\""]}}`])
  assert.deepEqual(JSON.parse(JSON.stringify(parse(given.filter(word => word !== '-c').join('\n')).mcp_servers)), { 'a.b': { args: ['x "y"'] } })
  assert.deepEqual([overridesOf(undefined), overridesOf('broken')], [[], []])
})

const noKeys: KeyStore = { resolve: () => Promise.resolve(undefined) }

/** A command that answers as Codex does, with a home of its own.
 * @param status What it says of the account, on its error output.
 */
function launcher(status = 'Logged in using ChatGPT') {
  const command = join(homes, 'codex work')
  const home = join(homes, 'work')
  mkdirSync(home, { recursive: true })
  writeFileSync(command, `#!/bin/sh
[ "$1" = "--org" ] && [ "$CODEX_HOME" = '${home}' ] || exit 9
shift
case "$1" in --version) echo 'codex-cli 0.177.4';; login) echo 'WARNING: something' >&2; echo '${status}' >&2; exit 1;; esac
`)
  chmodSync(command, 0o755)
  const config: SupplierConfig = { id: 'work', label: 'Work', models: [fast], launch: { command, arguments: ['--org'], configDirectory: home } }
  return { command, home, config, check: () => checkCommand([command, '--org'], { CODEX_HOME: home }) }
}

test('another command starts Codex in the home the user names, into which nothing is written', async () => {
  const { command, home, config, check } = launcher()
  const [supplier] = suppliersOf([config], homes, noKeys)
  assert.deepEqual([supplier?.fault, supplier?.command, supplier?.places], [undefined, [command, '--org'], { CODEX_HOME: home }])
  assert.deepEqual(await supplier?.environment(), { USER: userInfo().username, CODEX_HOME: home })
  assert.deepEqual(await check(), { version: '0.177.4' })
  assert.equal(await supplier?.refusalIn?.(homes), undefined)
  assert.deepEqual(readdirSync(home), [])
  for (const broken of [{ ...config, baseUrl: relay.baseUrl }, { ...config, launch: { command: 'codex', configDirectory: home } }, { ...config, settings: '= no' }]) {
    assert.equal(typeof suppliersOf([broken], homes, noKeys)[0]?.fault, 'string', JSON.stringify(broken))
  }
})

test('a command of Codex is signed out only when it says so', async () => {
  const said = async (status: string) => (await launcher(status).check()).problem
  assert.equal(await said('Not logged in'), 'signed-out')
  assert.equal(await said('API key configured - sk-…'), undefined)
  assert.equal(await said('Error checking login status: disk'), 'command-failed')
})

test('a missing sign-in is only certain while nothing has Codex use another service', async () => {
  const userConfig = join(homes, 'config.toml')
  const asked = (more: object = {}) => mayRunWithoutSignIn({ variables: [], settings: undefined, userConfig, directory: homes, ...more })
  assert.equal(await asked(), false)
  assert.equal(await asked({ variables: ['HTTPS_PROXY'] }), false)
  assert.equal(await asked({ variables: ['OPENAI_API_KEY'] }), true)
  assert.equal(await asked({ settings: 'model_provider = "mine"' }), true)
  mkdirSync(join(homes, '.codex'))
  writeFileSync(join(homes, '.codex', 'config.toml'), 'openai_base_url = "https://relay.example.invalid"\n')
  assert.deepEqual([await asked(), await asked({ directory: undefined })], [true, false])
  writeFileSync(userConfig, 'not = = toml')
  assert.equal(await asked({ directory: undefined }), true)
})

test('what a start brings goes by the home of the connection', () => {
  const { home, config } = launcher()
  writeFileSync(join(home, 'config.toml'), '[shell_environment_policy]\nexclude = ["THEIRS"]\n')
  const variables = { environment: [{ name: 'TEAM_TOKEN', credential: 'TEAM' }] }
  const connections = connectionsOf(() => [{ ...config, ...variables, settings: 'web_search = "live"' }], () => homes, noKeys)
  const agent = codex(codexConfigFile(undefined), standing(connections))
  const [supplier] = connections.suppliers
  const start = { cwd: homes, supplierId: supplier?.id, modelId: undefined, plugins: [], directories: [], fallbackModelIds: [] }
  const words = agent.launchArguments?.(start as never) ?? []
  assert.ok(words.includes('web_search="live"'))
  assert.ok(words.includes('shell_environment_policy.exclude=["THEIRS","TEAM_TOKEN"]'))
})
