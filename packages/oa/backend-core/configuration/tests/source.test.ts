/** Only synthetic provider files and login homes are consulted. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, linkSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { getLoginEnvironment, readConfiguration, summarize } from '../src/index.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-source-'))
  const workspacePath = join(root, 'project')
  const home = join(root, 'home')
  const dataRoot = join(root, 'data')
  const providerSource = join(root, 'source.json')
  for (const path of [home, dataRoot, workspacePath]) mkdirSync(path, { mode: 0o700 })
  const saved = { ...process.env }
  for (const key of Object.keys(process.env)) delete process.env[key]
  Object.assign(process.env, { HOME: home, PATH: '/usr/bin:/bin', SHELL: '/bin/zsh', OA_DATA_ROOT: dataRoot })
  writeFileSync(join(home, '.zshenv'), 'unsetopt GLOBAL_RCS\nexport CODEX_HOME=login-codex\n')
  t.after(() => {
    for (const key of Object.keys(process.env)) delete process.env[key]
    Object.assign(process.env, saved)
    rmSync(root, { recursive: true })
  })
  const input = { workspacePath, providerSource }
  const key = crypto.randomUUID()
  const alpha = { enabled: true, extends: 'claude', label: 'First', command: [join(root, 'fake'), '--custom'],
    env: { ANTHROPIC_AUTH_TOKEN: key, CLAUDE_CONFIG_DIR: 'claude-account' },
    options: { extraArgs: { name: 'value' } }, params: { other: [1, 2] },
    models: [{ id: 'one', label: 'One', thinkingOptions: [{ id: 'high', label: 'High' }] }] }
  const write = (providers: object, file = providerSource) => writeFileSync(file,
    JSON.stringify({ agents: { providers }, daemon: { appendSystemPrompt: '  hello\n', relay: { enabled: true } } }),
    { mode: 0o600 })
  return { home, root, input, key, alpha, write, dataRoot }
}

test('omission selects enabled Claude and Codex profiles on each launch, without projecting private settings', async (t) => {
  const { input, key, alpha, write } = fixture(t)
  const { config } = readConfiguration(input)
  const second = { extends: 'claude', label: 'Second', models: [] }
  const third = { extends: 'codex', label: 'Third', options: { service_tier: 'private-tier' } }
  write({ first: alpha, second, third, codex: { enabled: true }, off: { ...alpha, enabled: false }, other: { extends: 'acp' } })
  const first = await config.launch()
  assert.ok(first.environment === await getLoginEnvironment())
  assert.ok(JSON.stringify(first.agents.providers.first) === JSON.stringify(alpha))
  assert.deepEqual(Object.keys(first.agents.providers), ['first', 'second', 'third', 'codex'])
  assert.deepEqual(first.agents.providers.second, second)
  assert.deepEqual(first.agents.providers.third, third)
  assert.equal('appendSystemPrompt' in first && first.appendSystemPrompt, '  hello\n')
  assert.equal('daemon' in first, false)
  const publicData = JSON.stringify([config, summarize('server', { id: 'workspace', cwd: input.workspacePath })])
  assert.ok(!publicData.includes(key) && !publicData.includes(input.providerSource))
  const { config: selected } = readConfiguration({ ...input, providers: [
    { id: 'first', family: 'claude', model: 'different' }, { id: 'second', family: 'claude' },
  ] })
  assert.deepEqual(Object.keys((await selected.launch()).agents.providers), ['first', 'second'])
  write({ third })
  assert.deepEqual(Object.keys((await config.launch()).agents.providers), ['third'])
  await assert.rejects(selected.launch(), { code: 'oa:error.invalid' })
})

test('a new login uses both built-ins until its default source appears on a later launch', async (t) => {
  const { input, home, write, dataRoot } = fixture(t)
  const directory = join(home, '.paseo')
  const source = join(directory, 'config.json')
  const { config } = readConfiguration({ workspacePath: input.workspacePath })
  const first = await config.launch()
  const both = { claude: { enabled: true }, codex: { enabled: true } }
  assert.deepEqual(first.agents.providers, both)
  assert.ok(!('providerSource' in first))
  assert.equal(existsSync(directory), false)
  mkdirSync(directory)
  assert.deepEqual((await config.launch()).agents.providers, both)
  mkdirSync(join(dataRoot, 'paseo'), { mode: 0o700 })
  writeFileSync(join(dataRoot, 'paseo.lock'), JSON.stringify({ login: { HOME: home } }), { mode: 0o600 })
  write(both, join(dataRoot, 'paseo/config.json'))
  const protectedPaths = await config.readProtection(input.workspacePath)
  assert.ok(protectedPaths.directories.includes(directory))
  assert.ok(protectedPaths.directories.includes(join(home, '.claude')))
  assert.ok(protectedPaths.directories.includes(join(home, '.codex')))
  write({ claude: { enabled: true }, codex: { enabled: false } }, source)
  assert.deepEqual(await config.readProtection(input.workspacePath), protectedPaths)
  const next = await config.launch(true)
  assert.deepEqual(next.agents.providers, { claude: { enabled: true } })
  assert.ok('providerSource' in next && next.providerSource === source)
  write({}, source)
  assert.deepEqual((await config.launch()).agents.providers, {})
})

test('only a missing implicit source permits the default pair', async (t) => {
  const { input, home, write, root } = fixture(t)
  const { workspacePath } = input
  const path = join(home, '.paseo/config.json')
  const { config } = readConfiguration({ workspacePath })
  const missing = { code: 'oa:error.invalid', message: '找不到提供方来源文件。' }
  await assert.rejects(readConfiguration({ workspacePath, providerSource: path }).config.launch(), missing)
  await assert.rejects(readConfiguration({ workspacePath, providers: [{ id: 'profile', family: 'claude' }] }).config.launch(), missing)
  const one = readConfiguration({ workspacePath, providers: [{ id: 'codex', family: 'codex' }] })
  assert.deepEqual((await one.config.launch()).agents.providers, { codex: { enabled: true } })
  mkdirSync(join(home, '.paseo'))
  symlinkSync(join(root, 'absent'), path)
  await assert.rejects(config.launch(), missing)
  rmSync(path)
  writeFileSync(path, '{', { mode: 0o600 })
  await assert.rejects(config.launch(), { code: 'oa:error.invalid', message: '提供方来源文件格式错误或所选提供方不可用。' })
  write({ claude: { enabled: true } }, path)
  chmodSync(path, 0o666)
  await assert.rejects(config.launch(), { code: 'oa:error.forbidden', message: '提供方来源文件权限不安全或无法读取。' })
})

test('malformed, ambiguous, mismatched and untrusted sources fail without quoting private data', async (t) => {
  const { input, key, alpha, write } = fixture(t)
  const invalid = (error: unknown) => {
    assert.ok(error instanceof Error && !String(error).includes(key) && !JSON.stringify(error).includes(key))
    return true
  }
  const { config } = readConfiguration(input)
  await assert.rejects(config.launch(), invalid)
  for (const body of ['{"agents":{},"agents":{"providers":{}}}', '{"' + key + '":', '{"agents":null}']) {
    writeFileSync(input.providerSource, body, { mode: 0o600 })
    await assert.rejects(config.launch(), invalid)
  }
  write({ first: alpha, First: alpha })
  await assert.rejects(config.launch(), invalid)
  write({ first: alpha })
  const selected = readConfiguration({ ...input, providers: [{ id: 'first', family: 'codex' }] })
  await assert.rejects(selected.config.launch(), invalid)
  const link = input.providerSource + '.link'
  symlinkSync(input.providerSource, link)
  await assert.rejects(readConfiguration({ ...input, providerSource: link }).config.launch(), invalid)
  for (const dir of [config.dataRoot, config.workspacePath]) {
    const file = join(dir, 'settings')
    write({ first: alpha }, file)
    await assert.rejects(readConfiguration({ ...input, providerSource: file }).config.launch(), invalid)
  }
  chmodSync(input.providerSource, 0o666)
  await assert.rejects(config.launch(), { code: 'oa:error.forbidden' })
  chmodSync(input.providerSource, 0o600)
  linkSync(input.providerSource, input.providerSource + '.other')
  await assert.rejects(config.launch(), { code: 'oa:error.forbidden' })
})

test('the configuration folders of every provider are kept, also of those that do not run, without anything else of them', async (t) => {
  const { input, alpha, write } = fixture(t)
  const key = crypto.randomUUID()
  write({
    alpha, codex: { env: { CODEX_HOME: '/shared', OPENAI_API_KEY: key } },
    off: { enabled: false, extends: 'codex', env: { HOME: '/off', OPENAI_API_KEY: key } },
    other: { extends: 'claude', env: { CLAUDE_CONFIG_DIR: '/other', CODEX_HOME: 7 } }, foreign: { extends: 'acp', env: { HOME: '/foreign' } },
  })
  const settings = await readConfiguration(input).config.launch()
  assert.ok('accounts' in settings)
  const { accounts, agents } = settings
  assert.ok(!('off' in agents.providers))
  assert.deepEqual(accounts.slice(1), [
    { CODEX_HOME: '/shared' }, { HOME: '/off', CODEX_HOME: '/shared' }, { CLAUDE_CONFIG_DIR: '/other' },
  ])
})

test('file protection follows the running daemon, the current login and both source files', async (t) => {
  const { input, root, dataRoot, alpha, write } = fixture(t)
  const { config } = readConfiguration(input)
  const old = join(root, 'previous.json')
  mkdirSync(join(dataRoot, 'paseo'), { mode: 0o700 })
  writeFileSync(join(dataRoot, 'paseo.lock'), JSON.stringify({
    login: { HOME: root, CODEX_HOME: 'old-codex', source: old, accounts: [{ CODEX_HOME: 'stopped' }, { CLAUDE_CONFIG_DIR: 'unused' }] },
  }), { mode: 0o600 })
  write({ first: alpha, second: { extends: 'codex', env: { CODEX_HOME: 'moved' } },
    third: { extends: 'codex' }, off: { enabled: false, extends: 'codex', env: { CODEX_HOME: 'off' } } },
  join(dataRoot, 'paseo/config.json'))
  const paths = await config.readProtection(input.workspacePath)
  for (const path of Object.values(paths).flat()) assert.ok(isAbsolute(path))
  for (const name of ['login-codex', 'old-codex', 'moved', 'claude-account', 'stopped', 'unused']) {
    assert.ok(paths.directories.includes(join(input.workspacePath, name)))
  }
  assert.deepEqual(paths.files.sort(), [old, input.providerSource].sort())
  assert.deepEqual(paths.pictures.sort(), ['moved', 'old-codex'].map(name => join(input.workspacePath, name, 'generated_images')))
  rmSync(join(dataRoot, 'paseo/config.json'))
  await assert.rejects(config.readProtection(root), { code: 'oa:error.forbidden' })
})
