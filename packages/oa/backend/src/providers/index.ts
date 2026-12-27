/** Provider changes use the daemon's live configuration as their only source of stored values. */
import { isDeepStrictEqual } from 'node:util'
import { MASKED_ENV, type MutableDaemonConfig, type MutableDaemonConfigPatch, type ProviderOverride } from '@openatelier/backend-contract'
import type { ConfigClient } from './contract.ts'
import { visibleVariable } from './templates.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param config Live daemon configuration, also used by configuration events.
 * @returns A copy with environment values hidden and private plugin settings omitted.
 */
export function maskConfig(config: MutableDaemonConfig): MutableDaemonConfig {
  const { plugins: _plugins, pluginsEnabled: _enabled, providers, envOverrides, ...rest } = config
  const visible: MutableDaemonConfig = { ...rest, providers: {} }
  if (envOverrides) visible.envOverrides = Object.fromEntries(Object.keys(envOverrides).map(name => [name, MASKED_ENV]))
  visible.providers = Object.fromEntries(Object.entries(providers).map(([id, provider]) => {
    if (!isRecord(provider.env)) return [id, provider]
    const cli = provider.extends ?? id
    const env = Object.fromEntries(Object.entries(provider.env).map(([name, value]) => {
      if (typeof value === 'string' && visibleVariable(cli, name, value)) return [name, value]
      return [name, MASKED_ENV]
    }))
    return [id, { ...provider, env }]
  }))
  return visible
}

/** The editor refers to a variable that has since disappeared. */
class MissingProviderVariable extends /* plain-error: The editor recognizes this failure by code. */ Error {
  readonly code = 'oa/provider-variable-missing'
}

/** Objects merge recursively in the daemon. Arrays replace the entire previous value. */
function merged(current: Record<string, unknown>, submitted: Record<string, unknown>): Record<string, unknown> {
  const result = { ...current }
  for (const [key, value] of Object.entries(submitted)) {
    if (value === undefined) continue
    const previous = current[key]
    if (isRecord(previous) && isRecord(value)) result[key] = merged(previous, value)
    else result[key] = value
  }
  return result
}

function needsReplacement(current: Record<string, unknown>, provider: ProviderOverride): boolean {
  if (Object.keys(current).some(key => !Object.hasOwn(provider, key))) return true
  // A pure deletion merges to a no-op. The daemon then skips even the disk write.
  const result = merged(current, provider)
  return isDeepStrictEqual(result, current) && !isDeepStrictEqual(result, provider)
}

/**
 * @param client Connected daemon client.
 * @param id Stable provider id.
 * @param provider Complete settings. Masked values keep the same variable on this provider only.
 * @returns The configuration in use after reloading, with environment values masked.
 */
export async function saveProvider(client: ConfigClient, id: string, provider: ProviderOverride): Promise<MutableDaemonConfig> {
  const { config } = await client.getDaemonConfig()
  const current = config.providers[id]
  const next = { ...provider }
  if (provider.env) {
    const env = { ...provider.env }
    const stored = current?.env
    for (const [name, value] of Object.entries(env)) {
      if (value !== MASKED_ENV) continue
      if (!isRecord(stored) || !Object.hasOwn(stored, name) || typeof stored[name] !== 'string') {
        throw new MissingProviderVariable('Missing stored provider variable')
      }
      env[name] = stored[name]
    }
    next.env = env
  }
  const patch: MutableDaemonConfigPatch = { providers: { [id]: next } }
  if (current && needsReplacement(current, next)) {
    patch.removeProviders = [id]
    patch.metadataGeneration = { providers: config.metadataGeneration.providers }
  }
  await client.patchDaemonConfig(patch)
  try {
    await client.reloadDaemonConfig()
  } catch {
    // The write has committed. Retry only the reload, never resubmit credentials.
    await client.reloadDaemonConfig()
  }
  return maskConfig((await client.getDaemonConfig()).config)
}

/**
 * @param client Connected daemon client.
 * @param id Provider to remove, including its references in title generation.
 * @returns The resulting configuration with environment values masked.
 */
export async function removeProvider(client: ConfigClient, id: string): Promise<MutableDaemonConfig> {
  const { config } = await client.patchDaemonConfig({ removeProviders: [id] })
  return maskConfig(config)
}
