import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { validateProviders } from '../src/providers.ts'

const reason = '这家的名称、说明、模型或选项里带着密钥，请挪到环境变量'

test('safe options pass through and a credential copied to another provider disables only the recipient', () => {
  const secret = randomUUID()
  const options = { extraArgs: { filter: 'abc', marker: null }, additionalDirectories: ['/tmp/project'] }
  const providers = {
    first: { extends: 'claude', label: 'First', enabled: true, options, env: { KEY: secret } },
    second: { extends: 'claude', label: 'Second', enabled: true, params: { options, literal: secret } },
    third: { extends: 'codex', label: 'Third', enabled: true, options: { service_tier: 'custom' }, params: { x: 1 } },
    fourth: { extends: 'codex', label: 'Fourth', enabled: true, env: { TOKEN: secret, NAME: 'stable' },
      options: { nested: ['stable', 'a-stable-name'] } },
    fifth: { extends: 'codex', label: 'Fifth', enabled: true, env: { AUTH_MODE: 'proxy' }, options: { url: 'https://proxy.invalid' } },
  }
  const result = validateProviders(providers)
  expect(JSON.stringify(result.second)?.includes(secret)).toBe(false)
  expect(result.second).toEqual({ enabled: false, extends: 'claude', label: 'Second', description: reason })
  for (const id of ['first', 'third', 'fourth', 'fifth'] as const) {
    const expected = providers[id]
    expect(result[id]?.enabled).toBe(true)
    expect(JSON.stringify(result[id]?.options) === JSON.stringify('options' in expected ? expected.options : undefined)).toBe(true)
    expect(JSON.stringify(result[id]?.params) === JSON.stringify('params' in expected ? expected.params : undefined)).toBe(true)
  }
})

test.each([
  ['label', (key: string) => ({ label: 'Provider ' + key })],
  ['description', (key: string) => ({ description: key })],
  ['model ID', (key: string) => ({ models: [{ id: 'model-' + key, label: 'Example' }] })],
  ['model option', (key: string) => ({ models: [{ id: 'example', label: 'Example', thinkingOptions: [{ id: 'low', label: key }] }] })],
  ['additional model', (key: string) => ({ additionalModels: [{ id: 'extra', label: key }] })],
  ['shown model', (key: string) => ({ shownModels: [key] })],
  ['nested key', (key: string) => ({ options: { nested: [{ ['header-' + key]: 'value' }] } })],
  ['option value', (key: string) => ({ options: { header: 'Bearer ' + key } })],
] as const)('a credential in the %s is isolated even when its owner comes last', (field, unsafe) => {
  const key = randomUUID()
  const result = validateProviders({
    bad: { enabled: true, extends: 'codex', label: 'Bad', env: { NAME: 'example' }, command: ['example'],
      models: [{ id: 'model', label: 'Model' }], options: { value: 'example' }, ...unsafe(key) },
    good: { enabled: true, extends: 'claude', label: 'Good', env: { TOKEN: key } },
  })
  expect(result.good?.enabled).toBe(true)
  expect(result.good?.env?.TOKEN === key).toBe(true)
  expect(JSON.stringify(result.bad)?.includes(key)).toBe(false)
  expect(result.bad).toEqual({ enabled: false, extends: 'codex', label: field === 'label' ? 'bad' : 'Bad', description: reason })
})

test('a provider ID containing a credential is omitted even with a safe label', () => {
  const key = randomUUID()
  const result = validateProviders({
    ['example-' + key]: { enabled: true, extends: 'codex', label: 'Example' },
    good: { enabled: true, extends: 'claude', label: 'Good', env: { TOKEN: key } },
  })
  expect(Object.keys(result).length).toBe(1)
  expect(result.good?.enabled).toBe(true)
})

test('partial matches start at eight characters and array positions are not keys', () => {
  const short = randomUUID().slice(0, 7)
  const longer = randomUUID().slice(0, 8)
  const result = validateProviders({
    good: { enabled: true, extends: 'claude', label: 'Example ' + short, env: { TOKEN: short, API_KEY: longer, AUTH_MODE: '1' },
      options: { values: ['one', 'two'] } },
    bad: { enabled: true, extends: 'codex', label: 'Bad', params: { [short]: 'value' } },
    embedded: { enabled: true, extends: 'codex', label: 'Example ' + longer },
  })
  expect(result.good?.enabled).toBe(true)
  expect(result.bad?.enabled).toBe(false)
  expect(result.embedded?.enabled).toBe(false)
})

test('a key inside a longer text disables the provider too, in options, params and its label', () => {
  const secret = randomUUID()
  const env = { ANTHROPIC_AUTH_TOKEN: secret }
  for (const field of ['options', 'params']) {
    const { bad } = validateProviders({ bad: { enabled: true, extends: 'claude', label: 'Bad ' + secret, env,
      [field]: { extraArgs: { header: 'Bearer ' + secret } } } })
    expect(bad).toEqual({ enabled: false, extends: 'claude', label: 'bad', description: reason })
  }
})

test.each(['API_KEY', 'accessToken', 'CLIENT_SECRET', 'PASSWORD_ALT', 'AuthHeader'])(
  'an exact nested value from %s disables only its own provider, including when both settings exist', (name) => {
    for (const field of ['options', 'params']) {
      const secret = randomUUID()
      const result = validateProviders({
        bad: { enabled: true, extends: 'claude', label: 'Bad', env: { [name]: secret }, options: { fast_mode: true },
          [field]: { nested: [{ value: secret }] } },
        good: { enabled: true, extends: 'claude', label: 'Good', env: { [name]: secret }, models: [] },
      })
      expect(JSON.stringify(result.bad).includes(secret)).toBe(false)
      expect(result.bad).toEqual({ enabled: false, extends: 'claude', label: 'Bad', description: reason })
      expect(result.good?.enabled).toBe(true)
      expect(result.good?.env?.[name] === secret).toBe(true)
    }
  },
)
