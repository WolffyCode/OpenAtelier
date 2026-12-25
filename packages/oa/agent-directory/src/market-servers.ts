/** MCP servers a market lists, as this Host stores them. */
import { createHash } from 'node:crypto'
import type { McpNeed, McpServerEntry, NewerVersion } from '@openatelier/agent-contracts/extensions'
import type { ListedServer } from '@openatelier/agent-contracts/host'
import type { StoredExtensions } from './extension-store.ts'
import { serversOf } from './parsing.ts'

type StoredServer = StoredExtensions['mcpServers'][number]
type Transport = StoredServer['transport']

/** Where the user's value goes in a need's template. */
const slot = '{}'
const longestName = 64

/** @param need What a server asks for.
 * @param value What the user gave.
 * @returns What the variable becomes.
 */
export function filledIn({ template = slot }: McpNeed, value: string): string {
  return template.replace(slot, () => value)
}

/** @param server A stored server.
 * @returns The names of the values it needs and has not got.
 */
export function missingFrom({ needs = [], transport }: Pick<StoredServer, 'needs' | 'transport'>): string[] {
  const given = new Set(transport.variables.map(({ name }) => name))
  return needs.filter(({ name, isRequired }) => isRequired && !given.has(name)).map(({ name }) => name)
}

/** Finds a name agents can call a server by.
 * @param wanted What the market calls it.
 * @param isFree Whether a name can be used.
 * @returns The wanted name in the characters agents take, with a number when it is taken.
 */
export function serverNameFrom(wanted: string, isFree: (name: string) => boolean): string {
  const plain = wanted.replaceAll(/[^\w-]+/gu, '-').replaceAll(/^-+|-+$/gu, '').slice(0, longestName - 4) || 'server'
  let name = plain
  for (let count = 2; !isFree(name); count++) name = `${plain}-${String(count)}`
  return name
}

/** What the server runs or reaches, the version aside: a newer version of the same program is no other program. */
function reached(transport: Transport, version: string): unknown {
  const fixed = transport.variables.filter(variable => !variable.secret)
  if (transport.type !== 'stdio') return [transport.type, transport.url, fixed]
  return [transport.command, transport.args.map(argument => (version === '' ? argument : argument.replaceAll(version, ''))), fixed]
}

/** Puts a listed server in the place of the stored one, with the values the user gave.
 * @param listed The market's server.
 * @param stored The one there is.
 * @returns The transport to store.
 */
export function mergedTransport({ transport }: ListedServer, stored: StoredServer | undefined): Transport {
  const fixed = transport.variables.map(({ name, value }) => ({ name, secret: false as const, value }))
  const kept = (stored?.transport.variables ?? []).filter(({ name }) => !fixed.some(variable => variable.name === name))
  const variables = [...fixed, ...kept]
  return transport.type === 'stdio' ? { ...transport, args: [...transport.args], variables } : { ...transport, variables }
}

/** Tells what a newer version of a server does, when that is not what the stored one does.
 * @param listed The market's server.
 * @param stored The one there is.
 * @returns It, for the user to look at.
 */
export function newerServer(listed: ListedServer, stored: StoredServer): NewerVersion | undefined {
  const next = mergedTransport(listed, stored)
  const isSame = JSON.stringify(reached(next, listed.market.version)) === JSON.stringify(reached(stored.transport, stored.market?.version ?? ''))
  if (isSame) return undefined
  const { type, variables, ...target } = next
  const environment = Object.fromEntries(variables.map(variable => [variable.name, variable.secret ? '' : variable.value]))
  const declaration = { ...target, [type === 'stdio' ? 'env' : 'headers']: environment }
  return {
    fingerprint: createHash('sha256').update(JSON.stringify(next)).digest('hex'),
    runs: serversOf({ [stored.name]: declaration }), allows: [],
  }
}

/** @param server A stored server.
 * @returns It as the user sees it.
 */
export function serverEntry(server: StoredServer): McpServerEntry {
  const missing = missingFrom(server)
  return missing.length === 0 ? server : { ...server, missing }
}
