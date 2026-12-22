/**
 * The real `codex` command shut off from everything but one port on 127.0.0.1. A `codex` script placed first on the
 * daemon's PATH runs the real command under `sandbox-exec` with outbound connections limited to that port and to
 * local sockets, so neither Codex nor the proxy settings of this machine can reach anything outside it.
 */
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { stopLeftDaemon } from '../../../paseo-runtime/tests/support/left-daemon.ts'

const sandboxCommand = '/usr/bin/sandbox-exec'

/** @returns The real command, from OA_CODEX_COMMAND or the PATH, or undefined when there is none. */
export function realCodex(): string | undefined {
  const configured = process.env.OA_CODEX_COMMAND
  if (configured) return configured
  try {
    return execFileSync('/usr/bin/which', ['codex'], { encoding: 'utf8' }).trim() || undefined
  } catch {
    // `which` exits non-zero when there is no such command, which only means the run is skipped.
    return undefined
  }
}

/** @param directory Where the script and its sandbox profile go; it is put first on the daemon's PATH.
 * @param codex The real command.
 * @param port The only port Codex may connect to.
 */
export function writeOfflineCodex(directory: string, codex: string, port: number): void {
  const profile = join(directory, 'offline.sb')
  writeFileSync(profile, [
    '(version 1)', '(allow default)', '(deny network-outbound)', '(allow network-outbound (remote unix-socket))',
    `(allow network-outbound (remote ip "localhost:${port}"))`, '',
  ].join('\n'))
  const script = join(directory, 'codex')
  writeFileSync(script, `#!/bin/sh\nexec ${sandboxCommand} -f '${profile}' '${codex}' "$@"\n`)
  chmodSync(script, 0o755)
}

/** Nothing gets out through it, and it says who tried. */
export async function refusingProxy() {
  const asked: string[] = []
  const server = createServer((request, response) => {
    asked.push(String(request.url))
    response.writeHead(403).end()
  })
  server.on('connect', (request, socket) => {
    asked.push(String(request.url))
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const close = async () => {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  }
  return { port, asked, close }
}

/** The real command without a sandbox around it, for what Codex's own sandbox does: macOS starts none inside another.
 * Everything it sends beyond this machine goes to a proxy that refuses it. That Codex 0.177.4 takes the proxy for all of it was
 * checked with a sandbox that kills whoever connects anywhere else.
 * @param directory Where the script goes; it is put first on the daemon's PATH.
 * @param codex The real command.
 * @param proxyPort The port of `refusingProxy`.
 */
export function writeProxiedCodex(directory: string, codex: string, proxyPort: number): void {
  const names = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY'].flatMap(name => [name, name.toLowerCase()])
  const proxies = names.map(name => `${name}=http://127.0.0.1:${String(proxyPort)}`).join(' ')
  const script = join(directory, 'codex')
  writeFileSync(script, `#!/bin/sh\nexport ${proxies} NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\nexec '${codex}' "$@"\n`)
  chmodSync(script, 0o755)
}

/** How often Codex retries the fake endpoint and how long it waits for more of an answer, where a run sets them. */
export interface ProviderLimits {
  readonly request_max_retries?: number
  readonly stream_max_retries?: number
  readonly stream_idle_timeout_ms?: number
}

/** The variable that holds the fake endpoint's key. */
export const offlineKeyName = 'OA_FAKE_CODEX_KEY'

/** @param port The fake endpoint's port.
 * @param limits Retries and waiting of the provider; Codex's own defaults without them.
 * @returns Codex's own configuration for the run: the fake endpoint as its model provider, and questions in the default
 * mode, which 0.177.4 keeps behind a feature.
 */
export function offlineConfig(port: number, limits: ProviderLimits = {}): string {
  return [
    'model_provider = "fake"', '[model_providers.fake]', 'name = "Fake"', `base_url = "http://127.0.0.1:${port}/v1"`,
    `env_key = "${offlineKeyName}"`, 'wire_api = "responses"', ...Object.entries(limits).map(([name, value]) => `${name} = ${String(value)}`),
    '[features]', 'default_mode_request_user_input = true', '',
  ].join('\n')
}

/** @param port The fake endpoint's port.
 * @returns Codex's own configuration for a run on the user's own account, which is signed in nowhere, with the fake
 * endpoint in place of OpenAI's.
 */
export function signedOutConfig(port: number): string {
  return `openai_base_url = "http://127.0.0.1:${port}/v1"\n`
}

/**
 * The real `codex` command, shut off as above, for a whole window: the daemon's PATH, a Codex home whose model is the
 * fake endpoint, and the deployment patch that gives the Codex provider that home.
 * @param sandbox The window's isolated home and environment.
 * @param codex The real command.
 * @param port The fake endpoint's port.
 * @param key Its key.
 * @param config Codex's own configuration; the fake endpoint as its model provider without one.
 * @returns The patch, how to stop the daemon once the Host has stopped, and how to sign in.
 */
export function useOfflineCodex(
  sandbox: { home: string; env: NodeJS.ProcessEnv }, codex: string, port: number, key: string, config = offlineConfig(port),
) {
  const { home, env } = sandbox
  const bin = join(home, 'codex-bin')
  const codexHome = join(home, 'codex-home')
  mkdirSync(bin, { mode: 0o700 })
  mkdirSync(codexHome, { mode: 0o700 })
  writeOfflineCodex(bin, codex, port)
  writeFileSync(join(codexHome, 'config.toml'), config)
  env.PATH = `${bin}:${env.PATH ?? ''}`
  const local = '127.0.0.1,localhost'
  const settings = { env: { CODEX_HOME: codexHome, [offlineKeyName]: key, NO_PROXY: local, no_proxy: local } }
  const patch = join(home, 'codex.patch.yml')
  writeFileSync(patch, `- id: oa-paseo-runtime
  config:
    providers:
      codex: ${JSON.stringify(settings)}
- id: oa-agent-codex
  config:
    configDirectory: ${JSON.stringify(codexHome)}
`, { mode: 0o600 })
  /** Call it once the Host has stopped. */
  const stopDaemon = () => stopLeftDaemon(env)
  /** Signs in as the user would from a terminal, with a key; it is only stored. */
  const signIn = (value: string) => {
    execFileSync(join(bin, 'codex'), ['login', '--with-api-key'], {
      env: { HOME: home, PATH: env.PATH, CODEX_HOME: codexHome }, input: `${value}\n`, stdio: ['pipe', 'ignore', 'pipe'],
    })
  }
  return { patch, stopDaemon, signIn }
}
