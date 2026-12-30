import type {
  methods, Result, CreateWorkspaceRequestOptions, ListProviderControlsPayload, Preferences, ProviderSnapshot, RemoteError,
} from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { Json } from '@openatelier/contracts-plugin'
import type { CreateInput } from '../types.ts'

export type ChoiceSource = Extract<CreateWorkspaceRequestOptions['source'], { kind: 'directory' | 'managed_directory' }>

/** Persist only deliberate choices. Absence inherits defaults, null requests an explicit reset. */
export type ChoiceDraft = Pick<CreateInput, 'provider' | 'modeId' | 'providerOptions'> & {
  source?: ChoiceSource
  model?: CreateInput['model'] | null
  thinkingOptionId?: CreateInput['thinkingOptionId'] | null
}

export interface ChoicesState {
  source?: ChoiceSource
  preferences?: Preferences
  selection?: ChoiceDraft
  loading?: boolean
  /** A cold catalog has not resolved the first eligible provider yet. Never persisted. */
  waitingForDefault?: boolean
  providers: ProviderSnapshot | null
  settingError?: RemoteError | null
  notice?: Result<typeof methods.setMode>
  controlError?: RemoteError | null
  controlLoading?: boolean
  controls?: ListProviderControlsPayload | null
  draft: ChoiceDraft
  /** First submission uses the resolved workspace or creates one with the selected source. */
  opening?: { workspaceId: string; config: NonNullable<CreateInput['config']> }
    | { source: ChoiceSource; agent: NonNullable<CreateWorkspaceRequestOptions['agent']> }
  error: RemoteError | null
}

export interface ChoicesCommands {
  bindPreferences?(tab: Pick<ChatTabCommands, 'readPreferences' | 'editPreferences'>): () => void
  setProvider(provider: string): void
  refreshProviders(): Promise<void>
  setSource?(source: ChoiceSource): void
  setModel?(provider: string, modelId: string | null): Promise<void>
  setThinkingOption?(id: string | null): Promise<void>
  setMode?(id: string): Promise<void>
  dismissSettingNotice?(): void
  loadControls?(): Promise<void>
  setOption?(key: string, value: Json): Promise<void>
}
