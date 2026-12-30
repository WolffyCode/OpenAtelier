import type { FirstSubmission } from './types.ts'

export function creation({ opening, text: initialPrompt, attachments, retryOf }: FirstSubmission, draftId: string) {
  const key = (request: object) => draftCreationKey(draftId, retryOf ? { request, retryOf } : request)
  const clientMessageId = draftId + ':initial-message'
  const prompt = { initialPrompt, clientMessageId, ...(attachments.length && { attachments }) }
  if ('workspaceId' in opening) {
    const request = { ...opening, ...prompt }
    return { existing: { ...request, idempotencyKey: key(request) } }
  }
  const firstAgentContext = { ...(initialPrompt && { prompt: initialPrompt }), attachments }
  const request = { source: opening.source, agent: { ...opening.agent, ...prompt }, firstAgentContext }
  const idempotencyKey = key({ request, launchTarget: { kind: 'chat' } })
  return { workspace: { ...request, idempotencyKey } }
}

/** Leaves out where it goes in: the first attempt can register the folder, and then the same draft would go in elsewhere. */
export function isSameSubmission(first: FirstSubmission, second: FirstSubmission) {
  const [before, after] = [first, second].map(({ text, attachments, opening }) =>
    canonicalJson([text, attachments, 'config' in opening ? opening.config : opening.agent]))
  return before === after
}

/**
 * The creation key for a draft's request. The daemon keeps one request per key, so retrying the
 * same draft resumes its creation, while an edited draft is a new request with its own key.
 */
export function draftCreationKey(draftId: string, request: object): string {
  return `${draftId}:${hash(canonicalJson(request))}`
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))
      : entry,
  )
}

// 53-bit cyrb53: distinguishes the edits of one draft without WebCrypto, which needs HTTPS.
function hash(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
