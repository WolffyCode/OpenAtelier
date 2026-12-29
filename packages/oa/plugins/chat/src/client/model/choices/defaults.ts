import type { AgentSnapshotPayload } from '@openatelier/contracts-backend'
import {
  canSelectModel, canSelectProvider, findModel, resolveDefaultModel, resolveThinkingOptionId,
  type AgentModelDefinition, type AgentSelectOption, type ProviderSnapshotEntry,
} from './catalog.ts'

type Models = readonly AgentModelDefinition[] | null
type ModeId = AgentSnapshotPayload['availableModes'][number]['id']
type ThinkingByModel = Readonly<Record<AgentModelDefinition['id'], AgentSelectOption['id']>>
type ProviderPreferences = { model?: AgentModelDefinition['id']; mode?: ModeId; thinkingByModel?: ThinkingByModel }
type Fields = Pick<AgentSnapshotPayload, 'model' | 'thinkingOptionId'> & {
  provider: ProviderSnapshotEntry['provider'] | null
  modeId: ModeId | null
}

function canonicalId(models: Models, reference: string): string {
  const id = reference.trim()
  if (!id || !models) return id
  const model = findModel(models, id)
  if (model) return model.id
  if (id === 'default') return resolveDefaultModel(models)?.id ?? ''
  return ''
}

function preferredModel(models: Models, initial: string | null | undefined, saved: string | undefined): string {
  // An explicit model may be outside discovery; a remembered model belongs to its old catalog.
  if (initial?.trim()) return canonicalId(models, initial) || initial.trim()
  const id = saved?.trim() ?? ''
  if (!id || !models?.length) return id
  return canonicalId(models, id) || resolveDefaultModel(models)?.id || ''
}

function preferredMode(entry: ProviderSnapshotEntry | undefined, saved?: ModeId): ModeId {
  if (saved?.trim()) return saved.trim()
  if (!entry?.enabled || (entry.status !== 'ready' && entry.status !== 'loading')) return ''
  const { defaultModeId, modes = [] } = entry
  if (defaultModeId && (!modes.length || modes.some(mode => mode.id === defaultModeId))) return defaultModeId
  return modes[0]?.id ?? ''
}

function savedThinking(model: AgentModelDefinition | null, id: string, saved?: ThinkingByModel): string {
  if (!saved) return ''
  const keys = model ? [model.id, ...(model.aliases ?? [])] : [id]
  for (const key of keys) {
    const value = saved[key]?.trim()
    if (value) return value
  }
  return ''
}

function initialThinking(models: Models, model: string, initial?: Partial<Fields>): string {
  if (initial?.model?.trim() && canonicalId(models, initial.model) !== model) return ''
  return initial?.thinkingOptionId?.trim() ?? ''
}

/** Once waitingForModels is false, do not resolve again until the initial values change. */
export function resolveAgentForm(input: {
  entries: readonly ProviderSnapshotEntry[]
  initialValues?: Partial<Fields>
  preferences?: {
    provider?: ProviderSnapshotEntry['provider']
    providerPreferences?: Readonly<Record<string, ProviderPreferences>>
  } | null
  current?: Partial<Fields>
  userModified?: Partial<Record<keyof Fields, boolean>>
}) {
  const { entries, initialValues, preferences, current, userModified = {} } = input
  const provider = userModified.provider ? current?.provider ?? null
    : initialValues?.provider ?? preferences?.provider ?? current?.provider ?? null
  if (!provider) {
    const model = userModified.model ? current?.model ?? '' : ''
    const modeId = userModified.modeId ? current?.modeId ?? '' : ''
    return { provider, model, modeId, thinkingOptionId: '', waitingForModels: false }
  }
  const initial = initialValues?.provider && initialValues.provider !== provider ? undefined : initialValues
  const saved = preferences?.providerPreferences?.[provider]
  const entry = entries.find(item => item.provider === provider)
  const models = entry?.status === 'ready' ? (entry.models ?? []).filter(canSelectModel) : null
  const modeId = userModified.modeId ? current?.modeId ?? ''
    : initial?.modeId?.trim() || preferredMode(entry, saved?.mode)
  const model = userModified.model ? current?.model ?? '' : preferredModel(models, initial?.model, saved?.model)
  const target = findModel(models, model)
  const requested = userModified.thinkingOptionId ? current?.thinkingOptionId ?? ''
    : initialThinking(models, model, initial) || savedThinking(target, model, saved?.thinkingByModel)
  const thinkingOptionId = models ? resolveThinkingOptionId(target, requested) : requested
  const waitingForModels = entry !== undefined && entry.status !== 'ready'
  return { provider, model, modeId, thinkingOptionId, waitingForModels }
}

function modelChange(models: Models, reference: string, previous: Fields | null, saved?: ThinkingByModel) {
  const model = canonicalId(models, reference) || resolveDefaultModel(models)?.id || ''
  const target = findModel(models, model)
  const requested = previous && canonicalId(models, previous.model ?? '') === model
    ? previous.thinkingOptionId ?? '' : savedThinking(target, model, saved)
  return { model, thinkingOptionId: resolveThinkingOptionId(target, requested) }
}

export function selectProviderAndModel(current: Fields, entry: ProviderSnapshotEntry, reference: string, saved?: ProviderPreferences) {
  if (!canSelectProvider(entry)) return null
  const previous = current.provider === entry.provider ? current : null
  const modeId = previous?.modeId?.trim() || preferredMode(entry, saved?.mode)
  const models = (entry.models ?? []).filter(canSelectModel)
  return { provider: entry.provider, modeId, ...modelChange(models, reference, previous, saved?.thinkingByModel) }
}

export function selectModel(current: Fields, models: Models, reference: string, saved?: ThinkingByModel) {
  const listed = models?.filter(canSelectModel)
  const change = modelChange(listed?.length ? listed : null, reference, current, saved)
  return { provider: current.provider, modeId: current.modeId, ...change }
}

/** Display and submit the same choices without replacing the stored selection. */
export function resolveEffectiveSelection(form: Fields, entry: ProviderSnapshotEntry | undefined, isModelLoading: boolean) {
  const models = (entry?.models ?? []).filter(canSelectModel)
  const effectiveModelId = form.model?.trim() || resolveDefaultModel(models)?.id || ''
  const modes = entry?.modes ?? []
  const selectedMode = form.modeId?.trim() ?? ''
  const keepMode = isModelLoading || modes.some(mode => mode.id === selectedMode)
  const effectiveModeId = keepMode ? selectedMode : modes[0]?.id ?? ''
  const effectiveThinkingOptionId = form.thinkingOptionId?.trim()
    || models.find(model => model.id === effectiveModelId)?.defaultThinkingOptionId || ''
  return { effectiveModelId, effectiveModeId, effectiveThinkingOptionId }
}
