/** Check what a suite's Host is given, and that it starts, independently of the browser roster. */
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { isolatedEnvironment, startCanvasWeb } from './isolation.ts'
import { endSandbox } from './sandbox-end.ts'

it('takes nothing from a parent containing credentials, proxies and unrelated settings', () => {
  const names = [
    'PASEO_HOME', 'PASEO_TOKEN', 'DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY',
    'HTTPS_PROXY', 'http_proxy', 'ALL_PROXY', 'NO_PROXY', 'OA_DATA_ROOT', 'DSH_HOME',
    'OA_DOCUMENTS_DIRECTORY', 'DSH_TELEMETRY_DISABLED', 'UNRELATED_SETTING',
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
