/**
 * Runs inside the private daemon, which compiles it. Gives an agent the environment of the connection its Session was
 * created with. The Host hands environments over just before they are needed and they stay in this process's memory,
 * so no key is ever written to the daemon's files. `src/suppliers.ts` holds the same names for the Host.
 */
import { defineRpc } from '@getpaseo/plugin'
import type { PluginServerContext } from '@getpaseo/plugin/server'
import { z } from 'zod'

const supplierMetadataKey = 'oa.supplierId'
const supply = defineRpc({
  name: 'supply',
  input: z.object({ supplierId: z.string(), environment: z.record(z.string(), z.string()) }),
  output: z.object({}),
})

export default function contribute(server: PluginServerContext): () => void {
  const environments = new Map<string, Record<string, string>>()
  server.handle(supply, ({ supplierId, environment }) => {
    environments.set(supplierId, environment)
    return Promise.resolve({})
  })
  return server.addHook('agent.open.before', ({ request }) => {
    const supplierId = request.metadata?.[supplierMetadataKey]
    // Reading history starts no agent, and a Session without a mark uses the agent's own account.
    if (supplierId === undefined || request.purpose === 'history') return Promise.resolve(undefined)
    const environment = environments.get(String(supplierId))
    // Never falls back: the agent would otherwise run on the user's own account.
    if (!environment) return Promise.reject(new Error('This connection has no key'))
    return Promise.resolve({ ...request, env: { ...request.env, ...environment } })
  })
}
