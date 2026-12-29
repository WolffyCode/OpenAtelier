/** Synthetic local definitions. No ambient file or credential is consulted. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openDataRoot, prepareHome, readConfiguration, summarize } from '../src/index.ts'

const left = { id: 'example-alpha', family: 'claude', model: 'fixture[1m]' } as const
const right = { id: 'example-beta', family: 'codex', model: 'fixture-x' } as const
const alpha = {
  enabled: true, extends: left.family, label: 'Alpha',
  env: { ANTHROPIC_AUTH_TOKEN: 'alpha-sentinel', ANTHROPIC_BASE_URL: 'https://alpha.invalid/v1' },
  models: [{ id: left.model, label: 'First', isDefault: true }, { id: 'extra', label: 'Extra' }],
  disallowedTools: ['Write', 'Edit'],
}
const beta = {
  enabled: true, extends: right.family, label: 'Beta',
  env: { OPENAI_API_KEY: 'beta-sentinel', OPENAI_BASE_URL: 'https://beta.invalid' },
  models: [{ id: right.model, label: 'Second', isDefault: true }],
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-provider-config-'))
  t.after(() => rmSync(root, { recursive: true }))
  const dataRoot = join(root, 'data')
  const workspacePath = join(root, 'project')
  for (const dir of [dataRoot, workspacePath]) mkdirSync(dir, { mode: 0o700 })
  const providerSource = join(root, 'source.json')
  process.env.OA_DATA_ROOT = dataRoot
  const input = { workspacePath, executablePath: '/usr/bin', providerSource, providers: [left, right] }
  function write(providers: object) {
    writeFileSync(providerSource, JSON.stringify({ agents: { providers } }), { mode: 0o600 })
  }
  return { input, write }
}

test('only selected definitions reach their own overrides and the summary contains no private fields', (t) => {
  const { input, write } = fixture(t)
  const definitions = {
    [left.id]: { ...alpha, additionalModels: [], shownModels: [], order: 1, description: 'private-description' },
    [right.id]: beta,
    unselected: { command: ['ignored'], env: { THIRD: 'ignored' } },
    claude: { enabled: false }, codex: { enabled: false },
  }
  write(definitions)
  const { config, overrides } = readConfiguration(input)
  assert.deepEqual(overrides, { [left.id]: alpha, [right.id]: beta })
  assert.deepEqual(summarize(config, 'instance', 'work'), {
    instanceId: 'instance', status: 'oa:ready', workspace: { id: 'work', cwd: input.workspacePath },
  })
  assert.doesNotMatch(JSON.stringify(config), /sentinel|invalid|source\.json|description|Alpha|Beta/u)
  assert.deepEqual(readdirSync(process.env.OA_DATA_ROOT!), ['oa-root.json'])
  prepareHome(config)
  assert.deepEqual(readdirSync(process.env.OA_DATA_ROOT!, { recursive: true }).sort(), ['home', 'oa-root.json'])
  assert.deepEqual(readConfiguration({ ...input, providers: [right] }).overrides, { [right.id]: beta })
})

test('missing, ambiguous, inactive or unsafe selections fail without echoing source material', (t) => {
  const { input, write } = fixture(t)
  const invalid = (error: unknown) => {
    assert.ok(error instanceof Error && 'code' in error && error.code === 'oa:error.invalid')
    assert.doesNotMatch(String(error) + JSON.stringify(error), /sentinel|source\.json|invalid\/|Alpha|Beta/u)
    return true
  }
  for (const patch of [
    { enabled: false }, { extends: 'codex' }, { extends: 'unknown' }, { label: 'beta' },
    { models: [] }, { models: [alpha.models[1]] }, { models: beta.models },
    { models: [alpha.models[0], alpha.models[0]] }, { models: [...alpha.models, { ...beta.models[0], isDefault: true }] },
    { shownModels: ['extra'] }, { additionalModels: beta.models }, { command: ['ignored'] }, { params: {} },
    { options: {} }, { disallowedTools: [''] }, { env: beta.env }, { env: { ...alpha.env, ...beta.env } },
    { env: { ...alpha.env, ANTHROPIC_AUTH_TOKEN: 'sentinel\n' } },
    { env: { ...alpha.env, ANTHROPIC_AUTH_TOKEN: '' } },
    ...['http://alpha.invalid', 'https://user@alpha.invalid', 'https://alpha.invalid/?x', 'https://alpha.invalid/#x']
      .map(url => ({ env: { ...alpha.env, ANTHROPIC_BASE_URL: url } })),
  ]) {
    write({ [left.id]: { ...alpha, ...patch }, [right.id]: beta })
    assert.throws(() => readConfiguration(input), invalid)
  }
  write({ [right.id]: beta })
  assert.throws(() => readConfiguration(input), invalid)
  write({ [right.id]: beta, [left.id]: alpha, [left.id.toUpperCase()]: alpha })
  assert.throws(() => readConfiguration(input), invalid)
  write({ [right.id]: beta, [left.id]: alpha })
  assert.throws(() => readConfiguration({ ...input, providerSource: undefined }), invalid)
  assert.throws(() => readConfiguration({ ...input, providers: [{ ...left, id: left.family }] }), invalid)
  writeFileSync(input.providerSource, '{"agents":{},"agents":' + JSON.stringify({
    providers: { [right.id]: beta, [left.id]: alpha },
  }) + '}')
  assert.throws(() => readConfiguration(input), invalid)
  writeFileSync(input.providerSource, '{"sentinel":')
  assert.throws(() => readConfiguration(input), invalid)
})

test('the source must be an explicit trusted file outside the runtime and workspace', (t) => {
  const { input, write } = fixture(t)
  write({ [left.id]: alpha, [right.id]: beta })
  const link = input.providerSource + '.link'
  symlinkSync(input.providerSource, link)
  for (const providerSource of [link, 'relative', join(process.env.OA_DATA_ROOT!, 'missing'), input.workspacePath]) {
    assert.throws(() => readConfiguration({ ...input, providerSource }))
  }
  chmodSync(input.providerSource, 0o666)
  assert.throws(() => readConfiguration(input), { code: 'oa:error.forbidden' })
})

test('a derived Codex launch never provisions a home in a personal profile or through a linked root', (t) => {
  const { input, write } = fixture(t)
  write({ [right.id]: beta })
  const profile = join(process.env.OA_DATA_ROOT!, '.codex')
  const link = join(process.env.OA_DATA_ROOT!, 'linked')
  mkdirSync(profile, { mode: 0o700 })
  symlinkSync(profile, link)
  for (const dataRoot of [profile, link + '/']) {
    process.env.OA_DATA_ROOT = dataRoot
    assert.throws(() => readConfiguration({ ...input, providers: [right] }), { code: 'oa:error.forbidden' })
  }
  assert.deepEqual(readdirSync(profile), [])
})

test('an occupied runtime cannot be used to provision a Codex profile', (t) => {
  const { input, write } = fixture(t)
  write({ [right.id]: beta })
  openDataRoot()
  writeFileSync(join(process.env.OA_DATA_ROOT!, 'paseo.lock'), 'occupied')
  assert.deepEqual(readConfiguration({ ...input, providers: [right] }).config.providers, [right])
  assert.deepEqual(readdirSync(process.env.OA_DATA_ROOT!).sort(), ['oa-root.json', 'paseo.lock'])
})

test('caller directory identities and missing profile leaves are checked before home creation', (t) => {
  const { input, write } = fixture(t)
  write({ [right.id]: beta })
  const root = realpathSync(join(process.env.OA_DATA_ROOT!, '..'))
  const alias = join(root, 'alias')
  symlinkSync(process.env.OA_DATA_ROOT!, alias)
  const selected = { ...input, providers: [right] }
  const { HOME, CODEX_HOME } = process.env
  try {
    for (const [home, profile] of [
      [alias + '/', ''], [join(alias, 'home') + '/', ''], [root, alias + '/home/.codex/'],
      [root, alias + '/home/.CODEX'], [root, alias + '/home/more/missing'], [root, root + '/'],
    ] as const) {
      process.env.HOME = home
      process.env.CODEX_HOME = profile
      assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
      assert.deepEqual(readdirSync(process.env.OA_DATA_ROOT!), [])
    }
    const dangling = join(root, 'dangling')
    symlinkSync(join(process.env.OA_DATA_ROOT!, 'home'), dangling)
    process.env.HOME = dangling + '/'
    delete process.env.CODEX_HOME
    assert.throws(() => readConfiguration(selected))
    assert.deepEqual(readdirSync(process.env.OA_DATA_ROOT!), [])
    process.env.HOME = root
    openDataRoot()
    const home = join(process.env.OA_DATA_ROOT!, 'home')
    mkdirSync(home, { mode: 0o700 })
    const redirected = join(root, 'redirect')
    symlinkSync(home, redirected)
    process.env.HOME = redirected + '/'
    delete process.env.CODEX_HOME
    assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
    process.env.HOME = root
    process.env.CODEX_HOME = join(redirected, '.codex') + '/'
    assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
    assert.deepEqual(readdirSync(home), [])
    const profile = join(root, 'custom-profile')
    const child = join(profile, 'nested')
    mkdirSync(child, { recursive: true, mode: 0o700 })
    process.env.CODEX_HOME = profile + '/'
    process.env.OA_DATA_ROOT = child
    assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
    process.env.OA_DATA_ROOT = join(root, 'data')
    assert.deepEqual(readdirSync(child), [])
    process.env.CODEX_HOME = join(root, 'data-other')
    const { config } = readConfiguration(selected)
    assert.equal(config.environment.HOME, home)
    prepareHome(config)
    const upper = join(root, '.CODEX')
    mkdirSync(upper, { mode: 0o700 })
    const nested = join(upper, 'private')
    mkdirSync(nested, { mode: 0o700 })
    process.env.OA_DATA_ROOT = nested
    assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
    process.env.OA_DATA_ROOT = join(root, 'data')
    assert.deepEqual(readdirSync(nested), [])
    if (existsSync(join(root, 'DATA'))) {
      process.env.CODEX_HOME = join(root, 'DATA', 'HOME', '.CODEX') + '/'
      assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
    }
    process.env.HOME = redirected
    delete process.env.CODEX_HOME
    symlinkSync(profile, join(home, '.codex'))
    assert.throws(() => readConfiguration(selected), { code: 'oa:error.forbidden' })
  } finally {
    if (HOME === undefined) delete process.env.HOME
    else process.env.HOME = HOME
    if (CODEX_HOME === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = CODEX_HOME
  }
})

test('a stale private daemon record prevents any profile creation', (t) => {
  const { input, write } = fixture(t)
  write({ [right.id]: beta })
  openDataRoot()
  mkdirSync(join(process.env.OA_DATA_ROOT!, 'paseo'), { mode: 0o700 })
  writeFileSync(join(process.env.OA_DATA_ROOT!, 'paseo', 'paseo.pid'), 'occupied')
  assert.deepEqual(readConfiguration({ ...input, providers: [right] }).config.providers, [right])
  assert.deepEqual(readdirSync(process.env.OA_DATA_ROOT!).sort(), ['oa-root.json', 'paseo'])
})
