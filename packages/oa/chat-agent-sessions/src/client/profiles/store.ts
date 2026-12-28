/** Named agent settings. The host stores the entire list, including fields this editor does not know. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { HostBackend, MutableDaemonConfig, ProviderSnapshotEntry } from '@openatelier/backend-contract'
import type { DraftChoice } from '../directory/draft-store.ts'
import { preferredMode } from '../settings/controls.ts'

/** The original entry captured when opening an editor, including unknown fields. */
export type Profile = NonNullable<MutableDaemonConfig['agentProfiles']>[number]
const editable = ['name', 'provider', 'model', 'modeId', 'thinkingOptionId', 'options', 'icon', 'color', 'notes'] as const
type Fields = Pick<Profile, typeof editable[number]>
type Edit =
  | { kind: 'create'; fields: Fields }
  | { kind: 'edit' | 'copy'; original: Profile; fields: Partial<Fields> }
  | { kind: 'remove'; original: Profile }
  | { kind: 'move'; original: Profile; targetId: string }

function conflict() {
  return new HarnessError('Profile changed elsewhere', 'OA_PROFILE_CONFLICT')
}

function removed() {
  return new HarnessError('This profile has been deleted', 'OA_PROFILE_REMOVED')
}

function editedFields(fields: Partial<Fields>) {
  const changes: Record<string, unknown> = {}
  for (const key of editable) {
    if (Object.hasOwn(fields, key)) changes[key] = fields[key]
  }
  return changes
}

function revise(profiles: Profile[], edit: Edit) {
  if (edit.kind === 'create') {
    profiles.push({ ...editedFields(edit.fields), name: edit.fields.name, provider: edit.fields.provider, id: randomUUID() })
    return
  }
  const index = profiles.findIndex(item => item.id === edit.original.id)
  const current = profiles[index]
  if (!current) throw removed()
  if (!deepEqualJson(current, edit.original)) throw conflict()
  if (edit.kind === 'remove') {
    profiles.splice(index, 1)
    return
  }
  if (edit.kind === 'move') {
    const target = profiles.findIndex(item => item.id === edit.targetId)
    if (target < 0) throw removed()
    profiles.splice(index, 1)
    profiles.splice(target, 0, current)
    return
  }
  // The daemon echoes options twice. Sending the echo back would override edits to options.
  const { featureValues: _echo, ...next } = current
  const { fields } = edit
  const changedProvider = fields.provider !== undefined && fields.provider !== current.provider
  if (changedProvider) {
    delete next.model
    delete next.modeId
  }
  if (changedProvider || 'model' in fields && fields.model !== current.model) {
    delete next.thinkingOptionId
    // Omission tells the host to retain its stored options.
    next.options = {}
  }
  Object.assign(next, editedFields(fields))
  if (edit.kind === 'copy') profiles.splice(index + 1, 0, { ...next, id: randomUUID() })
  else profiles[index] = next
}

/** One writer per host in the window. Each write rereads the list after all preceding writes settle. */
export class ProfileStore {
  readonly profiles = createSnapshotStore<readonly Profile[]>([])
  private tail = Promise.resolve()
  private loaded = false
  private loading?: Promise<void>

  constructor(private readonly config: HostBackend['config']) {}

  /** Accept the same config response that supplied the provider catalog. */
  accept(config: MutableDaemonConfig): void {
    delete this.loading
    this.loaded = true
    this.profiles.set(config.agentProfiles ?? [])
  }

  /** Refresh on a daemon configuration change, ignoring reads superseded by a new snapshot. */
  async reload(): Promise<void> {
    const read = this.config.get().then((config) => {
      if (this.loading === read) this.accept(config)
    }, (error: unknown) => {
      if (this.loading === read) throw error
    })
    this.loading = read
    try {
      await read
    } finally {
      if (this.loading === read) delete this.loading
    }
  }

  /** @returns After the host has accepted and returned the updated list. Conflicts reject before patching. */
  write(edit: Edit): Promise<void> {
    const save = async () => {
      const latest = await this.config.get()
      const agentProfiles = [...latest.agentProfiles ?? []]
      revise(agentProfiles, edit)
      this.accept(await this.config.patch({ agentProfiles }))
    }
    this.tail = this.tail.then(save, save)
    return this.tail
  }

  /** Look up the creation-only prompt at send time, not when selecting the profile. */
  async forCreation(selected: { id: string; choice: DraftChoice } | undefined, choice: DraftChoice): Promise<DraftChoice> {
    const { systemPrompt: _prompt, ...settings } = choice
    if (!selected || selected.choice.provider !== choice.provider) return settings
    // A failed first load leaves no reader. A newer refresh may also supersede the read started here.
    if (!this.loaded && !this.loading) await this.reload()
    while (this.loading) await this.loading
    const entry = this.profiles.getSnapshot().find(item => item.id === selected.id)
    if (!entry) throw removed()
    if (entry.provider !== choice.provider) throw new HarnessError('Profile provider changed', 'OA_PROFILE_PROVIDER_CHANGED')
    return { ...settings, ...(entry.systemPrompt && { systemPrompt: entry.systemPrompt }) }
  }
}

/**
 * @param profile - Saved settings, not a patch to the existing draft.
 * @param provider - Current catalog row, absent when the provider has been removed.
 * @param current - Current live conversation, omitted for a draft.
 * @returns An entire draft choice, a staged provider switch, or just the specified live fields.
 */
export function profileChoice(
  profile: Profile, provider: ProviderSnapshotEntry | undefined, current?: { provider: string },
) {
  if (!provider || profile.provider !== provider.provider) return { kind: 'missing' } as const
  if (!provider.enabled) return { kind: 'disabled' } as const
  if (provider.status === 'loading' || profile.modeId && !provider.modes) return { kind: 'loading' } as const
  if (provider.status !== 'ready') return { kind: 'failed', error: provider.error } as const
  const { options } = profile
  if (current?.provider === provider.provider) {
    const thinkingOptionId = profile.thinkingOptionId?.trim()
    const modelId = profile.model?.trim()
    const requestedMode = profile.modeId?.trim()
    const config = {
      ...(modelId && { modelId }),
      ...(requestedMode && provider.modes?.some(mode => mode.id === requestedMode) && { modeId: requestedMode }),
      ...(thinkingOptionId && { thinkingOptionId }),
      ...(options && Object.keys(options).length && { options }),
    }
    return { kind: 'apply', config } as const
  }
  const models = provider.models?.filter(item => item.isSelectable !== false) ?? []
  const wanted = profile.model?.trim()
  const model = models.find(item => item.id === wanted) ?? models.find(item => wanted && item.aliases?.includes(wanted))
    ?? models.find(item => item.isDefault) ?? models[0]
  const modeId = preferredMode(provider.modes ?? [], provider.defaultModeId, profile.modeId?.trim())
  const efforts = model?.thinkingOptions ?? []
  const effort = profile.thinkingOptionId?.trim()
  const thinkingOptionId = efforts.find(item => item.id === effort)?.id
    ?? efforts.find(item => effort && item.metadata?.replacesThinkingOptionId === effort)?.id
    ?? efforts.find(item => item.id === model?.defaultThinkingOptionId)?.id ?? efforts[0]?.id
  const choice: DraftChoice = {
    provider: profile.provider, ...(model && { model: model.id }), ...(modeId && { modeId }),
    ...(thinkingOptionId && { thinkingOptionId }), ...(options && { providerOptions: options }),
  }
  if (current) return { kind: 'move', choice } as const
  return { kind: 'draft', id: profile.id, choice } as const
}
