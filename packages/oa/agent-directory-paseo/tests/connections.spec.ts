/** The connections of an agent follow what the user configures, and one that cannot be used leaves the others alone. */
import { onTestFinished, expect, test, vi } from 'vitest'
import type { ConnectionConfig } from '../src/connections.ts'
import { configured, Connections } from '../src/connections.ts'
import { misconfigured } from '../src/connections.ts'
import { officialSupplier } from '../src/standing.ts'
import { chosenModel, supplierEntries, supply } from '../src/suppliers.ts'
import { configuration } from './configured.ts'
import { providerSnapshot as ready, scripted } from './fake-paseo.ts'

interface Config extends ConnectionConfig { address?: string }
const models = [{ id: 'fast', label: 'Fast', contextWindow: 1000 }]
const relay = { id: 'relay', label: 'Relay', address: 'a', models }
const other = { id: 'other', label: 'Other', address: 'b', models }

function agentWith(written: Parameters<typeof configuration>[0]) {
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  onTestFinished(() => { warned.mockRestore() })
  const source = configuration<Config>(written)
  const connections = new Connections<Config>(() => source.config.suppliers.get(), entry => entry as Config, ({ id, address }) => {
    if (address === undefined) throw misconfigured(`Connection ${id} needs an address`)
    return { environment: () => Promise.resolve({ ADDRESS: address }) }
  })
  const { offered } = configured(source.ctx, source.config, connections, { resolve: () => Promise.resolve(undefined) })
  const agent = Object.defineProperties({ ...scripted }, Object.getOwnPropertyDescriptors(offered))
  return { source, agent }
}

test('a change shows at once, and a connection that stayed the same is the same object', () => {
  const { source, agent } = agentWith({ suppliers: [relay, other] })
  const [first] = agent.suppliers
  const changed = vi.fn()
  const stop = agent.followSuppliers?.(changed)
  source.change({ suppliers: [{ ...other, label: 'Renamed' }, relay], defaultSupplier: 'other' })
  expect(changed).toHaveBeenCalled()
  expect(agent.suppliers.map(({ label }) => label)).toEqual(['Renamed', 'Relay'])
  expect(agent.suppliers[1]).toBe(first)
  expect(agent.defaultSupplierId).toBe('other')
  stop?.()
  expect(source.listeners.size).toBe(0)
})

test('a connection that cannot be used is listed with that, offers nothing and starts nothing', async () => {
  const { agent } = agentWith({ suppliers: [{ id: 'broken', label: 'Broken', models }, relay], official: { enabled: true, position: 2 } })
  const entries = supplierEntries(agent, ready())
  expect(entries.map(({ id, status, problem }) => [id, status, problem])).toEqual([
    ['broken', 'unavailable', 'misconfigured'], ['relay', 'ready', undefined], [officialSupplier, 'ready', undefined],
  ])
  const input = { cwd: '/w' } as Parameters<typeof chosenModel>[2]
  expect(chosenModel(agent, ready(), input).supplier?.id).toBe('relay')
  await expect(supply({} as never, {} as never, agent, agent.suppliers[0], { provider: agent.provider, cwd: '/w' })).rejects.toThrow(/needs an address/u)
})

test('what is turned off is not offered, and the own account is while it is the only one', () => {
  const unlisted = (written: Parameters<typeof configuration>[0]) => (
    supplierEntries(agentWith(written).agent, ready()).filter(entry => entry.unlisted).map(({ id }) => id)
  )
  expect(unlisted({})).toEqual([])
  expect(unlisted({ suppliers: [relay] })).toEqual([officialSupplier])
  expect(unlisted({ suppliers: [{ ...relay, enabled: false }], official: { enabled: true } })).toEqual(['relay'])
  expect(unlisted({ suppliers: [relay], official: { enabled: true } })).toEqual([])
})

test('the own account offers the models the user picked, in that order', () => {
  const reported = supplierEntries(agentWith({}).agent, ready())[0]!.models
  const [known] = reported
  const { agent } = agentWith({ official: { models: [{ id: 'mine', label: 'Mine', strengths: ['low'], defaultStrength: 'low' }, { id: known!.id }] } })
  const [own] = supplierEntries(agent, ready())
  expect(own?.models.map(({ id, label, strengths, defaultStrengthId }) => [id, label, strengths.length, defaultStrengthId])).toEqual([
    ['mine', 'Mine', 1, 'low'], [known!.id, known!.label, known!.strengths.length, known!.defaultStrengthId],
  ])
  expect(own?.defaultModelId).toBe('mine')
})
