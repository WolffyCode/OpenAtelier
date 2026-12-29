import type { SessionOutboundMessage } from '@openatelier/contracts-backend'
import { canSelectModel, type AgentModelDefinition, type ProviderSnapshotEntry } from '../choices/catalog.ts'

type QueuedMessage = NonNullable<Extract<SessionOutboundMessage, {
  type: 'agent.queue.withdraw.response'
}>['payload']['item']>
type AgentAttachment = NonNullable<QueuedMessage['attachments']>[number]

export function canAddAttachment(file: Pick<File, 'size'>): boolean {
  return file.size <= 50 * 1024 * 1024
}

/** An existing conversation needs no directory or provider discovery to send. */
export function resolveSubmissionReadiness(draft: {
  text: string
  attachments: readonly { attachment: AgentAttachment | null }[]
  isConnected: boolean
  sending: boolean
}, first?: {
  providerCount: number
  provider: ProviderSnapshotEntry['provider'] | null
  model: AgentModelDefinition['id'] | null
  availableModels: readonly AgentModelDefinition[]
  isModelLoading: boolean
  hasDirectory: boolean
}) {
  if (!draft.text.trim() && !draft.attachments.length) return { ok: false, reason: 'initialPromptRequired' } as const
  if (!draft.isConnected) return { ok: false, reason: 'hostDisconnected' } as const
  if (draft.attachments.some(item => item.attachment === null)) return { ok: false, reason: 'attachments' } as const
  if (draft.sending) return { ok: false, reason: 'sending' } as const
  if (!first) return { ok: true } as const
  if (!first.providerCount) return { ok: false, reason: 'noProviders' } as const
  if (!first.provider) return { ok: false, reason: 'selectModel' } as const
  if (first.isModelLoading) return { ok: false, reason: 'modelDefaultsLoading' } as const
  if (!first.model && first.availableModels.some(canSelectModel)) return { ok: false, reason: 'noModelAvailable' } as const
  if (!first.hasDirectory) return { ok: false, reason: 'workspaceDirectoryNotFound' } as const
  return { ok: true } as const
}
