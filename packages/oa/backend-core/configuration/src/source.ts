/** Only the configured CLI families may contribute providers to the private daemon. */
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'
import type { ProviderSelection } from './providers.ts'
import { z } from 'zod'

const source = z.object({
  agents: z.object({ providers: z.record(z.string(), z.unknown()) }),
  daemon: z.object({ appendSystemPrompt: z.string().optional() }).optional(),
  features: z.object({
    dictation: z.object({ enabled: z.boolean().optional() }).optional(),
    voiceMode: z.object({ enabled: z.boolean().optional() }).optional(),
  }).optional(),
})

function requireValid(ok: boolean): asserts ok {
  if (!ok) throw new BackendError('oa:error.invalid')
}

function readSource(path: string, roots: string[]) {
  const canonical = realpathSync(path)
  const specified = resolve(path)
  for (const root of roots) {
    requireValid(!specified.startsWith(root + sep) && !canonical.startsWith(root + sep))
    // A missing volume cannot supply a real path. A mounted workspace may have an alias in any parent.
    let actual
    try { actual = realpathSync(root) } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code && ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP', 'ENXIO', 'ENODEV'].includes(code)) continue
      throw error
    }
    requireValid(!canonical.startsWith(actual + sep) && !specified.startsWith(actual + sep))
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o022) || stat.nlink !== 1) {
      throw new BackendError('oa:error.forbidden')
    }
    requireValid(stat.size <= 4 * 1024 * 1024)
    const text = readFileSync(fd, 'utf8')
    // JSON.parse silently overwrites duplicate keys, including escaped spellings of an ID.
    let keys = 0
    const data = JSON.parse(text, (_key, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) keys += Object.keys(value).length
      return value
    })
    for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/gu)) {
      if (match[1]) keys--
    }
    const result = source.safeParse(data)
    if (keys || !result.success) throw new BackendError('oa:error.invalid')
    return result.data
  } finally { closeSync(fd) }
}

const locationNames = ['HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'] as const

/** Only the paths. The rest of an environment can be a credential. */
function locationsOf(profile: unknown): { [name in typeof locationNames[number]]?: string } {
  const env = profile && typeof profile === 'object' && 'env' in profile ? profile.env : undefined
  if (!env || typeof env !== 'object') return {}
  const values = env as Record<string, unknown>
  return Object.fromEntries(locationNames.filter(name => typeof values[name] === 'string').map(name => [name, values[name]]))
}

/** The runtime validates selected definitions against the installed protocol. Keep all provider fields intact. */
export function readLaunchSource(path: string, selections: ProviderSelection[] | undefined, roots: string[]) {
  const data = readSource(path, roots)
  const selected = new Map(selections?.map(entry => [entry.id, entry.family]))
  const providers: Record<string, Record<string, unknown>> = {}
  const entries = Object.entries(data.agents.providers)
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const [id] of entries) {
    const canonical = id.toLowerCase()
    if (seen.has(canonical)) ambiguous.add(canonical)
    seen.add(canonical)
  }
  const accounts: ReturnType<typeof locationsOf>[] = []
  for (const [id, value] of entries) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const profile = value as Record<string, unknown>
    const family = id === 'claude' || id === 'codex' ? id : profile.extends
    if (family !== 'claude' && family !== 'codex') continue
    accounts.push({ ...locationsOf(data.agents.providers[family]), ...locationsOf(profile) })
    if (selections && !selected.has(id)) continue
    if (profile.enabled === false) continue
    requireValid(id !== 'constructor' && id !== '__proto__' && (!selections || selected.get(id) === family))
    requireValid(!ambiguous.has(id.toLowerCase()))
    providers[id] = profile
  }
  if (selections) requireValid(Object.keys(providers).length === selections.length)
  return {
    agents: { providers }, providerSource: path, accounts,
    ...(data.daemon?.appendSystemPrompt !== undefined && { appendSystemPrompt: data.daemon.appendSystemPrompt }),
    ...(data.features?.dictation?.enabled !== undefined && { dictation: data.features.dictation.enabled }),
    ...(data.features?.voiceMode?.enabled !== undefined && { voiceMode: data.features.voiceMode.enabled }),
  }
}
