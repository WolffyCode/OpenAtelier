import { encodeSessionReferenceUri, SESSION_REFERENCE_SCHEME } from '@deepseek-ai/dsh-session-reference/grammar'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * Read the target from a browser draft without looking up its display label.
 * @param ref - one canonical Session mention or URI.
 * @returns The Session id, absent for malformed or noncanonical input.
 */
export function referencedSessionId(ref: string): SessionId | undefined {
  const uri = ref.startsWith('@[') && ref.endsWith(')') ? ref.slice(ref.lastIndexOf('](') + 2, -1) : ref
  if (!uri.startsWith(SESSION_REFERENCE_SCHEME)) return undefined
  const payload = uri.slice(SESSION_REFERENCE_SCHEME.length)
  if (!/^[A-Za-z0-9_-]+$/u.test(payload)) return undefined
  try {
    const bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0))
    const decoded: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (typeof decoded !== 'string') return undefined
    const id = brandString<SessionId>(decoded)
    return encodeSessionReferenceUri(id) === uri ? id : undefined
  } catch {
    return undefined
  }
}
