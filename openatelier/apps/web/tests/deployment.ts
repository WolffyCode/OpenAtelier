import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { LocalConfiguration } from '@openatelier/backend-core-paseo-bridge'

/** Settings for a private instance in `root`, whose providers exist but always fail. */
export function deployment(root: string, family?: 'claude' | 'codex') {
  const dataRoot = root + '/data'
  const workspacePath = root + '/work'
  const executablePath = root + '/bin'
  for (const path of [dataRoot, workspacePath, executablePath]) mkdirSync(path, { mode: 0o700 })
  for (const id of ['codex', 'claude']) {
    writeFileSync(executablePath + '/' + id, '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const file = root + '/local.json'
  const template: LocalConfiguration = JSON.parse(readFileSync(new URL('../local.example.json', import.meta.url), 'utf8'))
  const providerSource = root + '/providers.json'
  const selected = template.providers.filter(entry => !family || entry.family === family)
  assert.equal(selected.length, family ? 1 : 2)
  const settings = { ...template, workspacePath, executablePath, providerSource, providers: selected }
  const providers = Object.fromEntries(template.providers.map(({ id, family, model }) => [id, {
    enabled: true, extends: family, label: 'private-' + id,
    models: [{ id: model, label: 'Test', isDefault: true }],
    env: family === 'claude'
      ? { ANTHROPIC_AUTH_TOKEN: 'synthetic-alpha', ANTHROPIC_BASE_URL: 'https://alpha.invalid' }
      : { OPENAI_API_KEY: 'synthetic-beta', OPENAI_BASE_URL: 'https://beta.invalid' },
  }]))
  writeFileSync(providerSource, JSON.stringify({ agents: { providers } }), { mode: 0o600 })
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 })
  return { dataRoot, file, settings }
}
