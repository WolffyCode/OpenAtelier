/**
 * The real `claude` command behind the owner's GLM relay, for optional local runs. The relay's address and key are read
 * once from the owner's Paseo configuration, which is never written, and stay in memory: a Host gets them as
 * environment variables and its patch only names those.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ProviderModel } from '../../../paseo-runtime/src/policy.ts'
import { stopLeftDaemon } from '../../../paseo-runtime/tests/support/left-daemon.ts'
import type { ConnectionModel } from '@openatelier/agent-directory-paseo'

const entryName = 'glm-opencodebay'
const addressVariable = 'OA_TEST_RELAY_URL'
const keyVariable = 'OA_TEST_RELAY_KEY'

/** The connection as the Host lists it, with the cheapest model at the lowest effort Paseo takes for it. */
export const relayChoice = { supplierId: 'relay', modelId: 'glm-5.3-flash[1m]', strengthId: 'low' }

/** What the owner's Paseo configuration says about the relay. */
export interface RelayEntry {
  readonly env: Readonly<Record<string, string>>
  readonly models: readonly ProviderModel[]
  readonly disallowedTools?: readonly string[]
}

/** @returns The relay entry, or undefined when this machine has none. */
export function relayEntry(): RelayEntry | undefined {
  const path = join(homedir(), '.paseo', 'config.json')
  if (!existsSync(path)) return undefined
  let config: { agents?: { providers?: Record<string, RelayEntry> } }
  try {
    config = JSON.parse(readFileSync(path, 'utf8')) as typeof config
  } catch {
    // The parser quotes the text around a syntax error, which may be another provider's credentials.
    throw new Error('~/.paseo/config.json is not valid JSON')
  }
  return config.agents?.providers?.[entryName]
}

/** Values shorter than this are not credentials, and replacing them would garble the evidence. */
const shortestSecret = 8

/** @param entry The relay entry.
 * @returns Replaces every credential and relay address in a text, the longest first so an address goes whole.
 */
export function redactor(entry: RelayEntry): (text: string) => string {
  const secrets = Object.values(entry.env)
  for (const value of Object.values(entry.env)) {
    if (URL.canParse(value)) secrets.push(new URL(value).host)
  }
  const ordered = secrets.filter(secret => secret.length >= shortestSecret).sort((a, b) => b.length - a.length)
  return text => ordered.reduce((result, secret) => result.split(secret).join('<redacted>'), text)
}

/** @param directory Private configuration directory of the command.
 * @returns Its environment. The directory keeps it away from the owner's settings and keychain entry, and it is signed in
 * nowhere, so only the relay can answer.
 */
export function claudeEnvironment(directory: string): Record<string, string> {
  return {
    CLAUDE_CONFIG_DIR: directory, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }
}

/** @param entry The relay entry.
 * @returns Its models as the Host's configuration takes them.
 */
export function relayModels(entry: RelayEntry): ConnectionModel[] {
  return entry.models.map(({ id, label, thinkingOptions = [] }) => ({
    id, label, strengths: thinkingOptions.map(level => ({ id: level.id, label: level.label })),
  }))
}

/** Put the relay into a Host's sandbox before it starts.
 * @param sandbox What `isolatedEnvironment()` returned. Its environment gains the address and the key.
 * @param entry The relay entry.
 * @returns The patch to start the Host with, the redaction for anything shown, and the cleanup after the Host stopped.
 */
export function useRelay(sandbox: { home: string; env: NodeJS.ProcessEnv }, entry: RelayEntry) {
  const { home, env } = sandbox
  const claude = join(home, 'claude')
  mkdirSync(claude, { mode: 0o700 })
  env[addressVariable] = entry.env.ANTHROPIC_BASE_URL
  env[keyVariable] = entry.env.ANTHROPIC_AUTH_TOKEN
  // Only the command goes out, so only it gets the proxy.
  const { HTTPS_PROXY = '', HTTP_PROXY = '' } = process.env
  const settings = {
    env: { ...claudeEnvironment(claude), ...(HTTPS_PROXY && { HTTPS_PROXY }), ...(HTTP_PROXY && { HTTP_PROXY }) },
    ...(entry.disallowedTools ? { disallowedTools: entry.disallowedTools } : {}),
  }
  const patch = join(home, 'relay.patch.yml')
  writeFileSync(patch, `- id: oa-paseo-runtime
  config:
    providers:
      claude: ${JSON.stringify(settings)}
- id: oa-agent-claude
  config:
    configDirectory: ${JSON.stringify(claude)}
    suppliers:
      - id: ${relayChoice.supplierId}
        label: GLM
        baseUrl: !!js process.env.${addressVariable}
        credential: ${keyVariable}
        models: ${JSON.stringify(relayModels(entry))}
`, { mode: 0o600 })
  /** Call it once the Host has stopped. The command has no account here, so nothing is lost by not waiting. */
  const stopDaemon = () => stopLeftDaemon(env)
  return { patch, redact: redactor(entry), stopDaemon }
}
