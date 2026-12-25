/** Check the HTTP fixture independently of the settings UI and browser roster. */
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { interpolate } from '@deepseek-ai/cordis-plugin-loader'
import { expect, it, onTestFinished, vi } from 'vitest'
import { isolatedEnvironment, startCanvasWeb, startKeyedModel } from './isolation.ts'
import { endSandbox } from './sandbox-end.ts'

it('counts authentication failures as well as successful Messages requests on loopback', async () => {
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const model = await startKeyedModel(sandbox)
  try {
    expect(model.requests()).toEqual([])
    const send = (key: string) => fetch(model.baseURL + '/messages', {
      method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-flash', messages: [{ role: 'user', content: 'test' }], stream: true }),
    })
    const rejected = await send('wrong-key')
    expect(rejected.status).toBe(401)
    await rejected.text()
    const accepted = await send(model.key)
    expect(accepted.status).toBe(200)
    expect(await accepted.text()).toContain('message_stop')
    expect(model.requests()).toEqual([
      { path: '/v1/messages', status: 401 },
      { path: '/v1/messages', status: 200 },
    ])
  } finally {
    await model.stop()
  }
})

it('takes nothing from a parent containing credentials, proxies and unrelated settings', () => {
  const names = [
    'PASEO_HOME', 'PASEO_TOKEN', 'DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY',
    'HTTPS_PROXY', 'http_proxy', 'ALL_PROXY', 'NO_PROXY', 'OA_DATA_ROOT', 'DSH_HOME',
    'OA_DOCUMENTS_DIRECTORY', 'DSH_TELEMETRY_DISABLED', 'OA_TEST_MESSAGES_URL', 'UNRELATED_SETTING',
  ]
  onTestFinished(() => { vi.unstubAllEnvs() })
  for (const name of names) vi.stubEnv(name, 'parent-' + name)
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const { home, env } = sandbox
  for (const name of names) expect(env[name]).not.toBe('parent-' + name)
  expect(env.PATH).toBe([join(home, 'code-host-tools'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter))
  expect(env.HOME).toBe(home)
  expect(env.DSH_HOME).toBe(join(home, 'data', 'dsh'))
  expect(env.OA_DOCUMENTS_DIRECTORY).toBe(join(home, 'documents'))
  expect(env.DSH_TELEMETRY_DISABLED).toBe('1')
  expect(Object.keys(env).sort()).toEqual([
    'HOME', 'PATH', 'DSH_AGENTS_HOME', 'DSH_HOME', 'DSH_TELEMETRY_DISABLED',
    'DSH_DESKTOP_ACCOUNT_SIGN_IN', 'DSH_DESKTOP_STARTUP_WELCOME', 'DSH_PRODUCT_NAME',
    'DSH_PRODUCT_COPYRIGHT', 'DSH_USER_AGENT_PRODUCT', 'DSH_USER_AGENT_VERSION',
    'DSH_USER_AGENT_URL', 'DSH_USER_AGENT_SUFFIX', 'DSH_CLIENT_TITLE', 'DSH_CLIENT_PRODUCT_NAME',
    'DSH_CLIENT_PRODUCT_VERSION', 'OA_CHANNEL', 'OA_DATA_ROOT', 'OA_DOCUMENTS_FOLDER', 'OA_DOCUMENTS_DIRECTORY',
  ].sort())
})

it('requires the keyed overlay to resolve an explicit loopback endpoint', () => {
  const patches = loadOverlayPatches('web', join(import.meta.dirname, 'keyed-model.patch.yml'))
  const config: unknown = patches.find(row => row.id === 'llm-deepseek')?.config
  const resolveConfig = (url?: string) => {
    // The loader's interpolate returns any; the test only compares what it resolved.
    const resolved: unknown = interpolate({ process: { env: { OA_TEST_MESSAGES_URL: url } } }, config)
    return resolved
  }
  expect(() => resolveConfig()).toThrow('OA_TEST_MESSAGES_URL')
  expect(() => resolveConfig('https://example.invalid/v1')).toThrow('OA_TEST_MESSAGES_URL')
  const loopback = 'http://127.0.0.1:8123/v1'
  expect(resolveConfig(loopback)).toMatchObject({ baseURL: loopback })
})

it('boots the desktop defaults on a loopback Web Host and completes its network audit', async () => {
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const web = await startCanvasWeb(sandbox, {})
  try {
    const endpoint = new URL(web.url)
    expect(endpoint.hostname).toBe('127.0.0.1')
    expect(endpoint.port).not.toBe('')
  } finally {
    await web.stop()
  }
}, 90_000)

it('finds no agent installed on this computer, whose account a suite must never use', () => {
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const folders = (sandbox.env.PATH ?? '').split(delimiter)
  for (const command of ['claude', 'codex', 'reclaude', 'recodex']) {
    expect(folders.filter(folder => existsSync(join(folder, command)))).toEqual([])
  }
})
