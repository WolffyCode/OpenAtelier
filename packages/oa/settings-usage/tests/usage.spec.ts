import { expect, it } from 'vitest'
import type { CliSettings, ProviderSettings } from '@openatelier/settings-models/types'
import { Ledger } from '../src/host/ledger.ts'
import { Usage } from '../src/host/usage.ts'

const provider = (id: string, more: Partial<ProviderSettings>): ProviderSettings => ({
  id, name: '', note: '', way: 'own', isOn: true, isFixed: false, address: '', key: { isStored: false }, command: '', directory: '', variables: [],
  models: [], ...more,
})
const place = { command: '', proxy: '', directory: '', variables: [] }
const claude: CliSettings = {
  id: 'claude-code', name: 'Claude', icon: 'claude', kind: 'claude', place,
  providers: [provider('relay', { name: 'DeepSeek', way: 'address', address: 'https://api.deepseek.com' })],
}
const codex: CliSettings = { id: 'codex', name: 'Codex', icon: 'codex', kind: 'codex', place, providers: [provider('official', { isFixed: true })] }

it('still names and prices what a removed CLI used, once its providers are gone', () => {
  const ledger = new Ledger(':memory:')
  const recorder = { conversations: new Map(), progress: undefined, gaps: () => new Map() }
  const usage = new Usage(ledger, recorder as never, {
    prices: () => [], subscriptions: () => ({}), money: () => ({ currency: 'CNY', rate: 7, showsEstimate: false }),
  })
  usage.take({ clis: [claude, codex] })
  const call = (key: string, modelId: string) => ({ key, at: Date.now(), modelId, input: 10, cacheRead: 0, cacheWrite: 0, output: 1 })
  ledger.write({ session: 'a', segment: 'a/0', reading: { mark: '', seen: 1 }, calls: [
    { call: call('1', 'deepseek-v4-pro'), house: { cli: 'claude-code', house: 'api.deepseek.com', name: 'DeepSeek' }, rate: undefined },
    { call: call('2', 'sol'), house: { cli: 'codex', house: 'codex/official', name: '' }, rate: undefined },
  ] })
  const before = usage.prices().houses
  usage.take({ clis: [claude, codex].map(cli => ({ ...cli, standing: 'removed' as const, providers: [] })) })
  const after = usage.prices()
  expect(before.map(({ house, way, isFixed, icon }) => [house, way, isFixed, icon])).toEqual([
    ['api.deepseek.com', 'address', false, 'claude'], ['codex/official', 'own', true, 'codex'],
  ])
  // The account a CLI came with has no name; it stays that account.
  expect(after.houses.map(({ house, way, icon }) => [house, way, icon])).toEqual([
    ['api.deepseek.com', 'address', 'claude'], ['codex/official', 'own', 'codex'],
  ])
  expect(after.houses[0]?.models).toEqual(before[0]?.models)
  expect([after.houses[0]?.models[0]?.listed === undefined, after.houses[0]?.hasCheapHours]).toEqual([false, true])
  expect(Object.keys(after.clis)).toEqual(['claude-code', 'codex'])
  ledger.close()
})
