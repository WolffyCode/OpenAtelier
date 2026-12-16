/** Local-only policy for the pinned server release. */
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join } from 'node:path'

const maxSocketBytes = 103
const localhost = '127.0.0.1'
const forbiddenPorts = new Set([6767, 7897])
const disabled = [
  'codex', 'copilot', 'opencode', 'pi', 'omp', 'cursor', 'mock',
  'antigravity', 'fx', 'goose', 'hermes', 'hoplite', 'muse',
]

/**
 * Paseo's settings for its Claude Code provider (`agents.providers.claude`), passed to the daemon as they are: the
 * environment of the command (such as an Anthropic-compatible endpoint and its token), the models it offers and the
 * tools it may not use. The daemon validates them; the provider is always enabled.
 */
export type ClaudeSettings = Readonly<Record<string, unknown>>

/** @param listen Private socket or loopback endpoint.
 * @param claude Settings for the Claude Code provider.
 * @returns Complete persisted configuration before the daemon boots.
 */
export function privateConfig(listen: string, claude: ClaudeSettings = {}) {
  const off = { enabled: false }
  const overrides = Object.fromEntries(disabled.map(id => [id, off]))
  return {
    daemon: {
      listen, relay: off, cors: { allowedOrigins: [] }, tools: off, usage: off,
      enableTerminalAgentHooks: false,
    },
    features: { webUi: off, dictation: off, voiceMode: off },
    pluginsEnabled: false,
    agents: {
      providers: { ...overrides, claude: { ...claude, enabled: true } },
      resumeOnStartup: false,
      skills: { selection: { mode: 'custom', skills: [] } },
    },
  }
}

/** @param home Canonical channel directory.
 * @returns Private socket path or a temporary loopback port if the path cannot fit.
 */
export async function endpoint(home: string): Promise<string> {
  const path = join(home, 'daemon.sock')
  if (Buffer.byteLength(path) <= maxSocketBytes) {
    return path
  }
  const server = createServer()
  server.listen(0, localhost)
  await once(server, 'listening')
  const address = server.address() as import('node:net').AddressInfo
  await server[Symbol.asyncDispose]()
  return `${localhost}:${address.port}`
}

/** @param home Canonical private home.
 * @param target Previously recorded endpoint.
 * @returns Whether the launcher could have selected this local target.
 */
export function isLocal(home: string, target: string): boolean {
  if (target === join(home, 'daemon.sock')) {
    return true
  }
  const match = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(target)
  const port = Number(match?.[1])
  const maxPort = 65535
  return port <= maxPort && !forbiddenPorts.has(port)
}
