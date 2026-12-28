/** Split trusted provider definitions before any configuration is written. */
import { ProviderOverridesSchema, type ProviderOverride } from '@getpaseo/protocol/provider-config'
import { BUILTIN_PROVIDER_IDS } from '@getpaseo/protocol/provider-manifest'
import { PaseoRuntimeError } from './api.ts'

const reserved = new Set([...BUILTIN_PROVIDER_IDS, 'mock', 'mock-slow', 'acp', 'constructor'])
const fields = ['enabled', 'extends', 'label', 'models', 'disallowedTools', 'env']
const modelFields = ['id', 'label', 'isDefault']
const families = {
  claude: ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'],
  codex: ['OPENAI_API_KEY', 'OPENAI_BASE_URL'],
} as const

function invalid(): never {
  throw new PaseoRuntimeError('oa:runtime.configuration')
}

function text(value?: string): value is string {
  return !!value?.trim() && !/\p{Cc}/u.test(value)
}

function route(value: string | undefined) {
  if (!text(value) || !/^https:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/iu.test(value)) invalid()
  const url = new URL(value)
  if (url.username || url.password || !url.hostname) invalid()
}

/** @param input Selected local profiles.
 * @returns Disk-safe definitions and a separate in-memory environment for each disabled base adapter.
 */
export function splitProviders(input: Record<string, ProviderOverride>) {
  const parsed = ProviderOverridesSchema.safeParse(input)
  if (!parsed.success) invalid()
  const entries = Object.entries(parsed.data)
  if (!entries.length || entries.length > 2 || entries.length !== Object.keys(input).length ||
      !entries.some(([, item]) => item.enabled)) invalid()
  const overrides: Record<string, ProviderOverride> = {}
  const settings: Record<string, { env: Record<string, string> }> = {}
  const derived = entries.some(([, item]) => item.extends === 'claude' || item.extends === 'codex')
  for (const [id, item] of entries) {
    if (item.enabled === undefined || item.options || item.params || id.length > 256) invalid()
    if (!derived) {
      const builtin = (id === 'claude' || id === 'codex') && !item.extends && !item.command
      const fixture = item.extends === 'acp' && !reserved.has(id)
      if (item.env || !(builtin || fixture)) invalid()
      overrides[id] = item
      continue
    }
    const { extends: family, env, ...profile } = item
    if ((family !== 'claude' && family !== 'codex') || settings[family] || reserved.has(id) ||
        !profile.enabled || !text(profile.label) || !env || !profile.models ||
        Object.keys(input[id]!).some(key => !fields.includes(key)) ||
        input[id]!.models?.some(model => Object.keys(model).some(key => !modelFields.includes(key))) ||
        profile.models.filter(model => model.isDefault).length !== 1 ||
        new Set(profile.models.map(model => model.id)).size !== profile.models.length ||
        profile.models.some(model => !text(model.id) || !text(model.label)) ||
        profile.disallowedTools?.some(tool => !text(tool))) invalid()
    const [credential, address] = families[family]
    if (Object.keys(env).length !== 2 || !text(env[credential])) invalid()
    route(env[address])
    settings[family] = { env }
    overrides[id] = { ...profile, extends: family }
  }
  const publicSettings = JSON.stringify(overrides)
  for (const { env } of Object.values(settings)) {
    if (Object.values(env).some(value => publicSettings.includes(JSON.stringify(value).slice(1, -1)))) invalid()
  }
  return { overrides, settings }
}
