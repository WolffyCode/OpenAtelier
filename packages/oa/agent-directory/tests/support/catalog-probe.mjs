/** Host plugin of the deployment test: writes down what the directory lists, once every agent has an answer. */
import { appendFileSync } from 'node:fs'

export const name = 'fixtureCatalogProbe'
export const inject = ['oaAgentDirectory', 'oaHostSource']

const settled = ({ availability, login }) => availability !== 'loading' && login !== 'checking'
/** Until its module is up an agent reads as not connected, which only the one without a module keeps. */
const connected = agents => [...agents.values()].filter(({ availability }) => availability !== 'not-connected').length > 1

export function apply(ctx, { output }) {
  const { id: hostId } = ctx.oaHostSource.local()
  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort() })
  const read = async () => {
    const agents = new Map()
    for await (const frame of ctx.oaAgentDirectory.catalog.follow({ hostId }, lifetime.signal)) {
      if (frame.kind === 'baseline') agents.clear()
      for (const entry of frame.kind === 'baseline' ? frame.entries : [frame.entry]) if (entry) agents.set(entry.id, entry)
      if (connected(agents) && [...agents.values()].every(settled)) break
    }
    appendFileSync(output, JSON.stringify([...agents.values()]) + '\n')
  }
  read().catch((error) => { appendFileSync(output, JSON.stringify({ failure: String(error) }) + '\n') })
}
