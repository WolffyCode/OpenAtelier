/** Editor gestures and toolbar policies shared by all surfaces. */
import type { Hint, Phase, Snapshot } from './types.ts'

const enter = { key: 'Enter' }
const escape = { key: 'Escape' }

/** Hint text for the editor gestures owned by DSH. */
export const COMPOSER_KEYS = {
  draft: [
    { key: enter, action: 'send' },
    { key: { ...enter, shift: true }, action: 'newline' },
  ],
  running: [
    { key: enter, action: 'steer' },
    { key: { ...enter, ctrl: true }, action: 'queue' },
    { key: escape, action: 'stop' },
  ],
  // A message put into the turn now would have the agent take the waiting request as refused.
  awaiting: [
    { key: enter, action: 'queue' },
  ],
} as const

/**
 * Format the hints for the editor owned by DSH.
 * @param phase - Session state.
 * @param readiness - model availability.
 * @returns ordered labels and chords.
 */
export function hintOf(phase: Phase, readiness: Snapshot['readiness']): Hint {
  if (phase === 'awaiting') return { placeholder: 'live', parts: COMPOSER_KEYS.awaiting }
  if (phase === 'idle') return { placeholder: 'live', parts: [] }
  if (phase === 'running') return { placeholder: 'live', parts: COMPOSER_KEYS.running }
  if (readiness === 'ready') return { placeholder: 'draft', parts: COMPOSER_KEYS.draft }
  const action = readiness === 'loading' ? 'cliLoading' : 'cliMissing'
  return { placeholder: 'draft', parts: [{ key: null, action }] }
}
