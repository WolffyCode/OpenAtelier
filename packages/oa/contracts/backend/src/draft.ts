import type { Json } from '@openatelier/contracts-plugin'
import type { TabRecord } from './layout.ts'

const messagePrefix = 'message:'

/**
 * A chat tab keeps every message that is not settled in a field of its own: `{ text, attachments, step, queuedId? }`.
 * Windows change a tab field by field, so none of them can overwrite or clear what another one sent.
 */
export function messageField(id: string) {
  return messagePrefix + id
}

/** @returns The kept messages by id, oldest first. A page wrote them, so their content is not checked. */
export function draftMessages(state: TabRecord['state'] = {}): [id: string, message: Json][] {
  return Object.entries(state).filter(([key]) => key.startsWith(messagePrefix))
    .map(([key, message]) => [key.slice(messagePrefix.length), message])
}

const inputField = 'input'
const attachmentPrefix = 'attachment:'

/** One atomic tab field. Concurrent writers choose the text and its input ID together. */
export type DraftInput = { id: string; text: string }

/** Each upload changes one field. A replacement input cannot inherit a late upload from the preceding input. */
export function attachmentField(inputId: string, fileId: string) {
  return attachmentPrefix + JSON.stringify([inputId, fileId])
}

export function draftFields(input: DraftInput, attachments: Json[]): Record<string, Json> {
  const fields: Record<string, Json> = { [inputField]: input }
  for (const file of attachments) {
    if (isRecord(file) && typeof file.id === 'string' && file.id) fields[attachmentField(input.id, file.id)] = file
  }
  return fields
}

/** Read the winning input without looking at attachment fields from any other draft. */
export function draftInput(state: TabRecord['state'] = {}): DraftInput | undefined {
  const input = state[inputField]
  if (!input || typeof input !== 'object' || Array.isArray(input)) return
  const { id, text } = input
  if (typeof id === 'string' && id && typeof text === 'string') return { id, text }
}

function attachmentEntries(state: TabRecord['state'] = {}, scope: 'current' | 'other') {
  const input = draftInput(state)
  return Object.entries(state).filter(([key, file]) => {
    if (!key.startsWith(attachmentPrefix) || !isRecord(file) || typeof file.id !== 'string' || !file.id) return false
    const current = !!input && key === attachmentField(input.id, file.id)
    return scope === 'current' ? current : !current
  })
}

/** A late text edit in another window can still make its input current. Only replace the files of the edited input. */
export function keepOtherDraftFiles(previous: TabRecord['state'], next: TabRecord['state']) {
  const other = attachmentEntries(previous, 'other')
  return other.length ? { ...Object.fromEntries(other), ...next } : next
}

/** Only the current input grants access. The caller validates each file reference before use. */
export function draftAttachments(state: TabRecord['state'] = {}): Json[] {
  return attachmentEntries(state, 'current').map(([, file]) => file)
}

function isRecord(value: Json | undefined): value is Record<string, Json> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param state - What a chat tab keeps: its input, and every message that is not settled.
 * @param attachmentId - Assigned by the upload.
 * @returns The stored image, unless the tab does not keep it. Its path still has to be checked before a read.
 */
export function draftImage(state: TabRecord['state'], attachmentId: string): { path: string; mimeType: string } | undefined {
  const kept = draftMessages(state).flatMap(([, message]) =>
    isRecord(message) && Array.isArray(message.attachments) ? message.attachments : [])
  const found = [...draftAttachments(state), ...kept].find(item => isRecord(item) && item.id === attachmentId)
  if (!isRecord(found) || found.role !== 'image') return
  const { path, mimeType } = found
  if (typeof path === 'string' && typeof mimeType === 'string' && mimeType.startsWith('image/')) return { path, mimeType }
}
