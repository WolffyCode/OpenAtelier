import type { Json } from '@openatelier/contracts-plugin'
import type {
  ChoiceDraft, ComposerAttachment, ComposerState, Draft, FirstSubmission, KeptMessage, MessageContent, UploadedAttachment,
} from './types.ts'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

function json(value: unknown): value is Json {
  if (Array.isArray(value)) return value.every(json)
  if (record(value)) return Object.values(value).every(json)
  return value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)
}

/** Pick the same fields on input and output. A File, byte buffer or upload attempt never belongs to a tab. */
export function uploaded(value: unknown): UploadedAttachment[] {
  if (!Array.isArray(value)) return []
  const files: UploadedAttachment[] = []
  for (const item of value) {
    if (!record(item)) continue
    const { type, id, fileName, mimeType, size, path, role } = item
    if (type !== 'uploaded_file' || typeof id !== 'string' || !id || typeof fileName !== 'string' ||
        typeof mimeType !== 'string' || typeof path !== 'string' || !path || typeof size !== 'number' ||
        !Number.isSafeInteger(size) || size < 0 || (role !== undefined && role !== 'image')) continue
    files.push({ type, id, fileName, mimeType, size, path, ...(role === 'image' && { role }) })
  }
  return files
}

function savedContent({ text, attachments }: Record<string, unknown>): MessageContent | undefined {
  if (typeof text !== 'string' || !Array.isArray(attachments)) return
  const files = uploaded(attachments)
  if (files.length === attachments.length) return { text, attachments: files }
}

export function savedFailure(value: unknown): KeptMessage['failure'] {
  if (!record(value) || typeof value.name !== 'string') return
  return { name: value.name, ...(typeof value.code === 'string' && { code: value.code }) }
}

export function savedMessage(id: string, value: unknown): KeptMessage | undefined {
  if (!record(value)) return
  const { step, queuedId, creation } = value
  const content = savedContent(value)
  if (!content) return
  const failure = savedFailure(value.failure)
  if (step === 'sent' && record(creation)) {
    const { kind, idempotencyKey } = creation
    if ((kind === 'agent' || kind === 'workspace') && typeof idempotencyKey === 'string' && idempotencyKey) {
      return { id, ...content, step, creation: { kind, idempotencyKey }, ...(failure && { failure }) }
    }
  }
  if (step === 'failed') return { id, ...content, step, ...(failure && { failure }) }
  if (step === 'sent' || step === 'unsent') return { id, ...content, step }
  if (step === 'withdrawing' && typeof queuedId === 'string') return { id, ...content, step, queuedId }
}

function submission(value: unknown): FirstSubmission | undefined {
  if (!record(value) || !record(value.opening) || !json(value.opening)) return
  const content = savedContent(value)
  const { source, agent, workspaceId, config } = value.opening
  const isComplete = typeof workspaceId === 'string' ? record(config) : record(source) && record(agent)
  if (content && isComplete) return { ...content, opening: value.opening as unknown as FirstSubmission['opening'],
    ...(typeof value.retryOf === 'string' && value.retryOf && { retryOf: value.retryOf }) }
}

export function savedFirst(value: unknown): FirstSubmission[] {
  return Array.isArray(value) ? value.flatMap(item => submission(item) ?? []) : []
}

export function savedChoices(fields: Record<string, unknown>) {
  const { source, provider, model, modeId, thinkingOptionId, providerOptions } = fields
  const location: ChoiceDraft['source'] = record(source) && source.kind === 'managed_directory' ? { kind: 'managed_directory' as const }
    : record(source) && source.kind === 'directory' && typeof source.path === 'string'
      ? { kind: 'directory' as const, path: source.path } : undefined
  return {
    ...(location && { source: location }),
    ...(typeof provider === 'string' && provider && { provider }),
    ...((model === null || typeof model === 'string') && { model }),
    ...(typeof modeId === 'string' && { modeId }),
    ...((thinkingOptionId === null || typeof thinkingOptionId === 'string') && { thinkingOptionId }),
    ...(record(providerOptions) && json(providerOptions) && { providerOptions }),
  } satisfies ChoiceDraft
}

/** A remote text edit must not remove a file still uploading in this window. */
export function restoreAttachments(draft: Draft, current: readonly ComposerAttachment[] = []): readonly ComposerAttachment[] {
  const local = current.filter(item => !item.attachment)
  const ready = (draft.attachments ?? []).map(({ position, ...attachment }, index) => ({
    attachment, position: position ?? index, localId: attachment.id, upload: 'ready' as const,
  }))
  return [...ready, ...local].toSorted((a, b) => a.position - b.position)
}

/** The shared draft has already selected its attachment field. Never carry a local upload across a replacement. */
export function reconcileAttachments(draft: Draft, current: ComposerState) {
  const same = draft.inputId === current.inputId
  const ready = restoreAttachments(draft, same ? current.attachments : [])
  const local = new Map(current.attachments.flatMap(row => row.attachment && row.selectedHere ? [[row.attachment.id, row] as const] : []))
  const attachments = ready.map(row => row.attachment && local.get(row.attachment.id) || row)
  if (same) return { attachments }
  const retained = new Set([
    ...draft.attachments ?? [], ...draft.kept?.flatMap(item => item.attachments) ?? [],
    ...draft.first?.flatMap(item => item.attachments) ?? [],
  ].map(file => file.id))
  const left = current.attachments.filter(row => !row.attachment || (row.selectedHere && !retained.has(row.attachment.id)))
  return { attachments, detached: [...current.detached ?? [], ...left] }
}
