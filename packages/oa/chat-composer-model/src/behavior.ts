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
  /** With a message taken back from the queue in the draft, which goes there again. */
  requeue: [
    { key: enter, action: 'requeue' },
    { key: { ...enter, ctrl: true }, action: 'steer' },
    { key: escape, action: 'stop' },
  ],
  /** The message waits to take the conversation to somebody else, so it never joins the turn. */
  handover: [
    { key: enter, action: 'queueFor' },
    { key: escape, action: 'stop' },
  ],
  handoverAwaiting: [
    { key: enter, action: 'queueFor' },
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
 * @param isTakenBack - whether the draft is a message taken back from the queue.
 * @param isHandedOver - whether somebody else answers it.
 * @returns ordered labels and chords.
 */
export function hintOf(phase: Phase, readiness: Snapshot['readiness'], isTakenBack = false, isHandedOver = false): Hint {
  if (isHandedOver && phase === 'running') return { placeholder: 'live', parts: COMPOSER_KEYS.handover }
  if (isHandedOver && phase === 'awaiting') return { placeholder: 'live', parts: COMPOSER_KEYS.handoverAwaiting }
  if (phase === 'awaiting') return { placeholder: 'live', parts: COMPOSER_KEYS.awaiting }
  if (phase === 'idle') return { placeholder: 'live', parts: [] }
  if (phase === 'running') return { placeholder: 'live', parts: isTakenBack ? COMPOSER_KEYS.requeue : COMPOSER_KEYS.running }
  if (readiness === 'ready') return { placeholder: 'draft', parts: COMPOSER_KEYS.draft }
  const action = readiness === 'loading' ? 'cliLoading' : 'cliMissing'
  return { placeholder: 'draft', parts: [{ key: null, action }] }
}
