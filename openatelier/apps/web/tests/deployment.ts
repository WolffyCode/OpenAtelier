import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const unavailable = '#!/bin/sh\nexit 1\n'

function providerPath(bin: string, codex = unavailable) {
  const check = new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/commands.ts', import.meta.url)
  return execFileSync(process.execPath, [fileURLToPath(check), bin], {
    input: JSON.stringify({ codex, claude: unavailable }), encoding: 'utf8',
  })
}

/** Settings for a private instance in `root`, whose providers exist but always fail. */
export function deployment(root: string, family?: 'claude' | 'codex') {
  const dataRoot = root + '/data'
  const workspacePath = root + '/work'
  const bin = root + '/bin'
  for (const path of [dataRoot, workspacePath, bin]) mkdirSync(path, { mode: 0o700 })
  for (const id of ['codex', 'claude']) {
    writeFileSync(bin + '/' + id, unavailable, { mode: 0o700 })
  }
  const file = root + '/local.json'
  const template: { providers: { id: string; family: string; model: string }[] } = JSON.parse(readFileSync(new URL('../local.example.json', import.meta.url), 'utf8'))
  const providerSource = root + '/providers.json'
  const selected = template.providers.filter(entry => !family || entry.family === family)
  assert.equal(selected.length, family ? 1 : 2)
  const executablePath = providerPath(bin)
  const settings = { workspacePath, providerSource, providers: selected }
  const keys = [crypto.randomUUID(), crypto.randomUUID()] as const
  const providers = Object.fromEntries(template.providers.map(({ id, family, model }) => [id, {
    enabled: true, extends: family, label: 'private-' + id, command: [bin + '/' + family],
    models: [{ id: model, label: 'Test', isDefault: true }],
    env: family === 'claude'
      ? { ANTHROPIC_AUTH_TOKEN: keys[0], ANTHROPIC_BASE_URL: 'https://alpha.invalid' }
      : { OPENAI_API_KEY: keys[1], OPENAI_BASE_URL: 'https://beta.invalid' },
  }]))
  writeFileSync(providerSource, JSON.stringify({ agents: { providers } }), { mode: 0o600 })
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 })
  return { dataRoot, file, settings, bin, executablePath, keys }
}

const inherited = new Map<string, NodeJS.ProcessEnv>()

function replaceEnvironment(environment: NodeJS.ProcessEnv) {
  for (const name of Object.keys(process.env)) delete process.env[name]
  Object.assign(process.env, environment)
}

/** Remove `root` after everything in it has stopped, with what a killed daemon left outside. Ends its isolated login. */
export function discard(root: string) {
  const environment = inherited.get(root)
  if (environment) replaceEnvironment(environment)
  inherited.delete(root)
  const leftover = new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/leftover.ts', import.meta.url)
  execFileSync(process.execPath, [fileURLToPath(leftover), root + '/data'], { env: {} })
  rmSync(root, { recursive: true, force: true })
}

/** An embedded application inherits this isolated login just like a double-clicked one. It ends with {@link discard}. */
export function isolatedLogin(root: string, path: string) {
  const home = root + '/login'
  mkdirSync(home, { mode: 0o700 })
  writeFileSync(home + '/.zshenv', 'unsetopt GLOBAL_RCS\n')
  inherited.set(root, { ...process.env })
  replaceEnvironment({
    HOME: home, PATH: path, SHELL: '/bin/zsh', TMPDIR: root, LANG: 'en_US.UTF-8', OA_DATA_ROOT: root + '/data',
  })
  return home
}

/** Use the private stdio fixture for conversations that need a live provider. */
export function configureProvider(root: string) {
  const { file, dataRoot, settings, bin } = deployment(root)
  const provider = new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/provider.mjs', import.meta.url)
  const codex = '#!' + process.execPath + '\n' + readFileSync(provider, 'utf8')
  writeFileSync(bin + '/codex', codex)
  const home = isolatedLogin(root, providerPath(bin, codex))
  const config = {
    workspacePath: settings.workspacePath,
    providers: [{ id: 'codex', family: 'codex', model: 'fixture' }],
  }
  writeFileSync(file, JSON.stringify(config))
  return { file, dataRoot, config, home }
}
