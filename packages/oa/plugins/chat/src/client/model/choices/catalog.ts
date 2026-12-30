import type { SessionOutboundMessage } from '@openatelier/contracts-backend'

export type ProviderSnapshotEntry = Extract<SessionOutboundMessage, {
  type: 'get_providers_snapshot_response'
}>['payload']['entries'][number]
export type AgentModelDefinition = NonNullable<ProviderSnapshotEntry['models']>[number]
export type AgentSelectOption = NonNullable<AgentModelDefinition['thinkingOptions']>[number]

export function canSelectProvider(entry: ProviderSnapshotEntry): boolean {
  return entry.enabled && entry.status === 'ready'
}

/** The backend disables a provider whose options carry a key and says so in its description. */
export const unsafe = '这家的选项里带着密钥，请挪到环境变量'

export function unavailableReason(entry: ProviderSnapshotEntry): string | undefined {
  if (canSelectProvider(entry)) return
  if (entry.description === unsafe) return unsafe
  return entry.error || (entry.status === 'loading' ? '加载中…' : '用不了')
}

export function canSelectModel(model: AgentModelDefinition): boolean {
  return model.isSelectable !== false
}

export function resolveDefaultModel(models: readonly AgentModelDefinition[] | null): AgentModelDefinition | null {
  return models?.find(model => model.isDefault) ?? models?.[0] ?? null
}

export function findModel(models: readonly AgentModelDefinition[] | null, reference: string): AgentModelDefinition | null {
  const id = reference.trim()
  if (!models || !id) return null
  return models.find(model => model.id === id) ?? models.find(model => model.aliases?.includes(id)) ?? null
}

export function resolveThinkingOptionId(model: AgentModelDefinition | null, requested: string): AgentSelectOption['id'] {
  if (!model?.thinkingOptions?.length) return ''
  const options = model.thinkingOptions
  const id = requested.trim()
  if (id && options.some(option => option.id === id)) return id
  // The provider, not the picker, applies a declared replacement at submission.
  if (options.find(option => option.metadata?.replacesThinkingOptionId === id)?.id) return id
  return model.defaultThinkingOptionId ?? options[0]?.id ?? ''
}
