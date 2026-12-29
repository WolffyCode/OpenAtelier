import type { SessionOutboundMessage } from '@openatelier/contracts-backend'
import { canSelectModel, type AgentModelDefinition, type ProviderSnapshotEntry } from '../choices/catalog.ts'

type QueuedMessage = NonNullable<Extract<SessionOutboundMessage, {
  type: 'agent.queue.withdraw.response'
}>['payload']['item']>
type AgentAttachment = NonNullable<QueuedMessage['attachments']>[number]

export const FILE_UPLOAD_MAX_BYTES = 50 * 1024 * 1024

export function canAddAttachment(file: Pick<File, 'size'>): boolean {
  return file.size <= FILE_UPLOAD_MAX_BYTES
}

/** An existing conversation needs no directory or provider discovery to send. */
export function resolveSubmissionReadiness(draft: {
  text: string
  attachments: readonly { attachment: AgentAttachment | null }[]
  isConnected: boolean
  sending: boolean
}, opening?: {
  providerCount: number
  provider: ProviderSnapshotEntry['provider'] | null
  effectiveModelId: AgentModelDefinition['id'] | null
  availableModels: readonly AgentModelDefinition[]
  isModelLoading: boolean
  hasDirectory: boolean
}) {
  if (!draft.text.trim() && !draft.attachments.length) return { ok: false, reason: 'initialPromptRequired' } as const
  if (!draft.isConnected) return { ok: false, reason: 'hostDisconnected' } as const
  if (draft.attachments.some(item => item.attachment === null)) return { ok: false, reason: 'attachments' } as const
  if (draft.sending) return { ok: false, reason: 'sending' } as const
  if (!opening) return { ok: true } as const
  if (!opening.providerCount) return { ok: false, reason: 'noProviders' } as const
  if (!opening.provider) return { ok: false, reason: 'selectModel' } as const
  if (opening.isModelLoading) return { ok: false, reason: 'modelDefaultsLoading' } as const
  if (!opening.effectiveModelId && opening.availableModels.some(canSelectModel)) return { ok: false, reason: 'noModelAvailable' } as const
  if (!opening.hasDirectory) return { ok: false, reason: 'workspaceDirectoryNotFound' } as const
  return { ok: true } as const
}
