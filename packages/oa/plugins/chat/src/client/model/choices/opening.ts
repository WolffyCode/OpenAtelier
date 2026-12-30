import { methods, type Preferences } from '@openatelier/contracts-backend'
import type { ChatState, ChatCalls, ChoiceDraft, ChoicesState, ChoiceSource } from '../types.ts'
import { canSelectModel, canSelectProvider, findModel, resolveDefaultModel, resolveThinkingOptionId } from './catalog.ts'
import { resolveAgentForm, resolveEffectiveSelection } from './defaults.ts'

/** Keep a choice already shown. On a cold start a faster reply must not decide the default. */
export function selectedProvider({ draft, providers, preferences, waitingForDefault, selection }: ChoicesState): string | undefined {
  if (draft.provider) return draft.provider
  const preferred = preferences?.provider
  if (preferred && (!providers || providers.entries.some(item => item.provider === preferred))) return preferred
  const entries = providers?.entries ?? []
  const first = entries.find(entry => canSelectProvider(entry) || (entry.enabled && entry.status === 'loading'))
  if (first?.status === 'loading' && !selection && (waitingForDefault || !entries.some(canSelectProvider))) return
  return first?.provider
}

export function location(draft: ChoiceDraft, preferences?: Preferences, cwd?: string): ChoiceSource | undefined {
  const path = preferences?.recentDirectories?.[0] ?? cwd
  return draft.source ?? (path ? { kind: 'directory', path } : undefined)
}

export async function existingWorkspace(api: ChatCalls, cwd: string, current: () => boolean) {
  let cursor: string | undefined
  let latest: { id: string; time: number } | undefined
  do {
    const page = await api.invoke(methods.workspaces, [{
      filter: { cwd }, sort: [{ key: 'activity_at', direction: 'desc' }],
      page: { limit: 100, ...(cursor && { cursor }) },
    }])
    if (!current()) return
    for (const entry of page.entries) {
      if (entry.workspaceDirectory !== cwd || entry.archivingAt) continue
      const time = Date.parse(entry.activityAt ?? entry.updatedAt ?? entry.createdAt ?? '') || 0
      if (!latest || time > latest.time) latest = { id: entry.id, time }
    }
    cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined
  } while (cursor)
  return latest?.id
}

/** Draft identity survives discovery failures. A missing model list and a pending list have different wire results. */
export function configuration(state: ChoicesState, workspaceId?: string):
Pick<ChoicesState, 'selection' | 'opening' | 'loading' | 'error'> {
  const { providers, draft, source, preferences } = state
  const provider = selectedProvider(state)
  const entries = providers?.entries ?? []
  const entry = entries.find(item => item.provider === provider)
  const loading = !providers || entry?.status === 'loading' || (!provider && entries.some(item => item.enabled && item.status === 'loading'))
  const blocked = { opening: undefined, selection: undefined, loading, error: null }
  if (loading && provider && state.selection?.provider === provider) return { ...blocked, selection: state.selection }
  if (!provider || !source || loading) return blocked
  if (entry && !canSelectProvider(entry)) return blocked
  const models = entry?.models?.filter(canSelectModel) ?? []
  const saved = preferences?.providerPreferences?.[provider]
  const initial = { ...draft, provider }
  if (draft.model === null || (!draft.model && !saved?.model)) initial.model = resolveDefaultModel(models)?.id
  const form = resolveAgentForm({ entries, preferences, initialValues: initial })
  const effective = resolveEffectiveSelection(form, entry, false)
  // A catalog can lose a stored selection. Only the backend can decide whether it still works.
  const model = findModel(models, effective.effectiveModelId)
  const modelId = model?.id ?? draft.model ?? resolveDefaultModel(models)?.id
  const modeId = effective.effectiveModeId
  const thinking = draft.thinkingOptionId || (model && (draft.thinkingOptionId === null
    ? resolveThinkingOptionId(model, '') : effective.effectiveThinkingOptionId))
  const options = draft.providerOptions ?? saved?.options
  const selection = {
    provider, ...(modelId && { model: modelId }), ...(thinking && { thinkingOptionId: thinking }),
    ...(modeId && { modeId }), ...(options && Object.keys(options).length && { providerOptions: options }),
  }
  if (source.kind === 'managed_directory') return { selection, loading, error: null, opening: { source, agent: selection } }
  const config = { ...selection, cwd: source.path }
  return { selection, loading, error: null, opening: workspaceId ? { workspaceId, config } : { source, agent: config } }
}

type OpeningState = Pick<ChatState, 'session' | 'choices'>

/** The session can invalidate bootstrap synchronously after a rejected create, before another discovery. */
export function missingDefault({ session, choices }: OpeningState) {
  if (session.target || choices.source?.kind === 'managed_directory') return
  const missing = session.bootstrap?.defaultDirectory
  if (missing && choices.source && choices.source.path === session.refusedDirectory) return missing
  if (!missing || (choices.source && choices.source.path !== missing &&
      (choices.draft.source || choices.preferences?.recentDirectories?.[0] === choices.source.path))) return
  return missing
}

export function openingFor(state: OpeningState) {
  if (state.session.target || state.session.connection !== 'oa:ready' || missingDefault(state)) return
  return state.choices.opening
}
