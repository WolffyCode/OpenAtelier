/** What Codex is told as it starts. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { configuration, standing } from '../../agent-directory-paseo/tests/configured.ts'
import { configured, Connections } from '@openatelier/agent-directory-paseo'
import { codex } from '../src/agent.ts'
import type { SupplierConfig } from '../src/suppliers.ts'

let root: string
let userConfig: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-codex-settings-')))
  userConfig = join(root, 'home', 'config.toml')
  mkdirSync(join(root, 'home'))
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

test('a start adds no Codex trust override', () => {
  const start = { supplierId: brandString<SupplierId>('official'), plugins: [], directories: [], fallbackModelIds: [] }
  const given = codex(userConfig, standing()).launchArguments?.(start) ?? []
  assert.deepEqual(given, [])
})

test('a secret variable of the CLI reaches Codex and not the commands it runs, besides the ones the user keeps from them', () => {
  const place = { environment: [{ name: 'MCP_TOKEN', credential: 'stored' }, { name: 'LANG', value: 'C' }] }
  const { ctx, config } = configuration<SupplierConfig>({ place })
  const none = new Connections<SupplierConfig>(
    () => [], written => written as SupplierConfig, () => ({ environment: () => Promise.resolve({}) }),
  )
  writeFileSync(userConfig, '[shell_environment_policy]\nexclude = ["MINE"]\n')
  const agent = codex(userConfig, configured(ctx, config, none, { resolve: () => Promise.resolve(undefined) }))
  const given = agent.launchArguments?.({ supplierId: brandString<SupplierId>('official'), plugins: [], directories: [], fallbackModelIds: [] }) ?? []
  assert.deepEqual(given.slice(0, 2), ['-c', 'shell_environment_policy.exclude=["MINE","MCP_TOKEN"]'])
})

test('Codex is told how much the model it starts on holds, where the connection says so', () => {
  const relay = brandString<SupplierId>('relay')
  const models = [{ id: 'big', label: 'Big', contextWindow: 200_000 }, { id: 'plain', label: 'Plain' }]
  const config = { id: relay, label: 'Relay', baseUrl: 'https://relay.example.invalid/v1', models }
  const connections = new Connections<SupplierConfig>(
    () => [config], written => written as SupplierConfig, () => ({ environment: () => Promise.resolve({}) }),
  )
  const windowOn = (supplierId: SupplierId, modelId?: string) => codex(userConfig, standing(connections)).launchArguments?.({
    supplierId, plugins: [], directories: [], fallbackModelIds: [], ...(modelId === undefined ? {} : { modelId }),
  })
  assert.deepEqual(windowOn(relay, 'big'), ['-c', 'model_context_window=200000'])
  assert.deepEqual([windowOn(relay, 'plain'), windowOn(brandString<SupplierId>('official'), 'big')], [[], []])
})
