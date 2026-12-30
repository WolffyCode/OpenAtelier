/** Validate the private launch profile before publishing it to the daemon. */
import { ProviderOverridesSchema, type ProviderOverride } from '@getpaseo/protocol/provider-config'
import { BUILTIN_PROVIDER_IDS } from '@getpaseo/protocol/provider-manifest'
import { PaseoRuntimeError } from './api.ts'

const reserved = new Set([...BUILTIN_PROVIDER_IDS, 'mock', 'mock-slow', 'acp', 'constructor'])
const secretName = /KEY|TOKEN|SECRET|PASSWORD|AUTH/i
const unsafe = '这家的名称、说明、模型或选项里带着密钥，请挪到环境变量'

function invalid(): never {
  throw new PaseoRuntimeError('oa:runtime.configuration', '提供方配置格式不正确，请检查来源文件。')
}

/** A short value would also be found inside of ordinary words. */
const shortestPart = 8

function containsSecret(value: unknown, secrets: Set<string>): boolean {
  if (typeof value === 'string') {
    if (secrets.has(value)) return true
    for (const secret of secrets) {
      if (secret.length >= shortestPart && value.includes(secret)) return true
    }
    return false
  }
  if (Array.isArray(value)) return value.some(child => containsSecret(child, secrets))
  return value !== null && typeof value === 'object' &&
    Object.entries(value).some(([key, child]) => containsSecret(key, secrets) || containsSecret(child, secrets))
}

/** Check public fields against every selected provider before exposing the catalogue or a conversation snapshot. */
export function validateProviders(input: Record<string, ProviderOverride>) {
  const result = ProviderOverridesSchema.safeParse(input)
  if (!result.success) invalid()
  const providers = result.data
  const credentials = new Set<string>()
  for (const [id, profile] of Object.entries(providers)) {
    const family = profile.extends
    if (id === 'claude' || id === 'codex') {
      if (family) invalid()
    } else if (reserved.has(id) || !profile.label?.trim() ||
      (family !== 'claude' && family !== 'codex' && family !== 'acp')) invalid()

    for (const [name, value] of Object.entries(profile.env ?? {})) {
      if (value && secretName.test(name)) credentials.add(value)
    }
  }
  if (!credentials.size) return providers

  for (const [id, profile] of Object.entries(providers)) {
    if (containsSecret(id, credentials)) {
      delete providers[id]
      continue
    }
    const { extends: family, label, description, models, additionalModels, shownModels, options, params } = profile
    const unsafeLabel = containsSecret(label, credentials)
    if (!unsafeLabel && !containsSecret([description, models, additionalModels, shownModels, options, params], credentials)) continue
    providers[id] = {
      enabled: false, ...(family && { extends: family }),
      label: label && !unsafeLabel ? label : id, description: unsafe,
    }
  }
  return providers
}
