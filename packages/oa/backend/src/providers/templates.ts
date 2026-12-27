/** Settings for providers derived from a built-in CLI. */
import type { ProviderOverride } from '@openatelier/backend-contract'

type Cli = 'claude' | 'codex'

/** A display name is required even when its slug has no ASCII characters. */
class MissingProviderLabel extends /* plain-error: The editor recognizes this failure by code. */ Error {
  readonly code = 'oa/provider-label-missing'
}

function displayName(label: string): string {
  const name = label.trim()
  if (!name) throw new MissingProviderLabel('Missing provider label')
  return name
}

/**
 * Allocate once when adding a provider. A rename keeps the id used by existing conversations.
 * @param cli Built-in provider to extend.
 * @param label Display name.
 * @param taken All registered ids, including disabled providers.
 * @returns The first free id for this name.
 */
export function newProviderId(cli: Cli, label: string, taken: ReadonlySet<string>): string {
  const slug = displayName(label).replace(/[A-Z]/g, letter => letter.toLowerCase()).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  let base = slug
  if (!slug || slug === cli) base = `${cli}-custom`
  else if (!slug.startsWith(`${cli}-`)) base = `${cli}-${slug}`
  let candidate = base
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${base}-${suffix}`
  return candidate
}

type Settings = Omit<ProviderOverride, 'extends' | 'label' | 'command'> & {
  label: string
  enabled: boolean
}

type Endpoint = { address: string; key: string }
type Launch = { command: string[]; address?: never; key?: never }
type ClaudeEndpoint = Endpoint & { keyVariable?: 'ANTHROPIC_AUTH_TOKEN' | 'ANTHROPIC_API_KEY' }

/**
 * @param input Complete settings including only the model aliases explicitly supplied in env.
 * @returns An address or launcher backed by Claude.
 */
export function claudeProvider(input: Settings & (ClaudeEndpoint | Launch)): ProviderOverride {
  const label = displayName(input.label)
  if ('command' in input) return { ...input, label, extends: 'claude' }
  const { address, key, keyVariable = 'ANTHROPIC_AUTH_TOKEN', env, ...settings } = input
  return {
    ...settings,
    label,
    extends: 'claude',
    env: { ...env, ANTHROPIC_BASE_URL: address, [keyVariable]: key },
  }
}

const protectKey = ['-c', 'shell_environment_policy.exclude=["OPENAI_API_KEY"]', '-c', 'features.shell_snapshot=false']

/**
 * @param input Complete Codex settings.
 * @returns A provider using the CLI's own home. Paseo builds the temporary model provider from env.
 */
export function codexProvider(input: Settings & (Endpoint | Launch)): ProviderOverride {
  const label = displayName(input.label)
  if ('command' in input) return { ...input, label, extends: 'codex', command: [...input.command, ...protectKey] }
  const { address, key, env, ...settings } = input
  return {
    ...settings,
    label,
    extends: 'codex',
    command: ['codex', ...protectKey],
    env: { ...env, OPENAI_BASE_URL: address, OPENAI_API_KEY: key },
  }
}

const claudeVisible = new Set([
  'CLAUDE_CONFIG_DIR', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_FABLE_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL',
])

/**
 * @param cli Built-in provider or the base of a custom provider.
 * @param name Environment variable name.
 * @param value Stored value, checked for credentials on relay addresses.
 * @returns Whether the editor may see the value.
 */
export function visibleVariable(cli: unknown, name: string, value: string): boolean {
  if (cli === 'claude' && claudeVisible.has(name)) return true
  if (cli === 'codex' && name === 'CODEX_HOME') return true
  const relay = cli === 'claude' && name === 'ANTHROPIC_BASE_URL' || cli === 'codex' && name === 'OPENAI_BASE_URL'
  if (!relay || value.includes('?') || value.includes('#')) return false
  const url = URL.parse(value)
  if (!url || url.username || url.password) return false
  return url.protocol === 'https:' || url.protocol === 'http:'
}
