/** Synthetic local definitions. No ambient file or credential is consulted. */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { readConfiguration, summarize } from '../src/index.ts'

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
  const input = { dataRoot, workspacePath, executablePath: '/usr/bin', providerSource, providers: [left, right] }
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
  assert.deepEqual(summarize(config, 'instance', 'work', new Set([left.id])), {
    instanceId: 'instance', status: 'oa:ready', workspace: { id: 'work', cwd: input.workspacePath },
    providers: [{ ...left, available: true }, { ...right, available: false }],
  })
  assert.doesNotMatch(JSON.stringify(config), /sentinel|invalid|source\.json|description|Alpha|Beta/u)
  assert.deepEqual(readdirSync(input.dataRoot, { recursive: true }), ['home'])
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
  for (const providerSource of [link, 'relative', join(input.dataRoot, 'missing'), input.workspacePath]) {
    assert.throws(() => readConfiguration({ ...input, providerSource }))
  }
  chmodSync(input.providerSource, 0o666)
  assert.throws(() => readConfiguration(input), { code: 'oa:error.forbidden' })
})

test('a derived Codex launch never provisions a home in a personal profile or through a linked root', (t) => {
  const { input, write } = fixture(t)
  write({ [right.id]: beta })
  const profile = join(input.dataRoot, '.codex')
  const link = join(input.dataRoot, 'linked')
  mkdirSync(profile, { mode: 0o700 })
  symlinkSync(profile, link)
  for (const dataRoot of [profile, link + '/']) {
    assert.throws(() => readConfiguration({ ...input, dataRoot, providers: [right] }), { code: 'oa:error.forbidden' })
  }
  assert.deepEqual(readdirSync(profile), [])
})

test('an occupied runtime cannot be used to provision a Codex profile', (t) => {
  const { input, write } = fixture(t)
  write({ [right.id]: beta })
  writeFileSync(join(input.dataRoot, 'paseo.lock'), 'occupied')
  assert.throws(() => readConfiguration({ ...input, providers: [right] }), { code: 'oa:error.conflict' })
  assert.deepEqual(readdirSync(input.dataRoot), ['paseo.lock'])
})
