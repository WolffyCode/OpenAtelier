/** Editor gestures and toolbar policies shared by all surfaces. */
import type { EnterKeys } from '@openatelier/chat-agent-sessions/client/service'
import type { Hint, Phase, Snapshot } from './types.ts'

const enter = { key: 'Enter' }
const escape = { key: 'Escape' }

/** Hint text for the editor gestures owned by DSH. */
export const COMPOSER_KEYS = {
  draft: [
    { key: enter, action: 'send' },
    { key: { ...enter, shift: true }, action: 'newline' },
  ],
  /** The message waits to take the conversation to somebody else, so it never joins the turn. */
  handover: [
    { key: enter, action: 'queueFor' },
    { key: escape, action: 'stop' },
  ],
} as const

/** The keys while a turn runs, also while it waits for the user. */
function runningKeys({ plain, accelerated, modEnter }: EnterKeys): Hint['parts'] {
  const other: Hint['parts'] = plain === accelerated ? [] : [{ key: { ...enter, ctrl: true }, action: accelerated }]
  return [{ key: modEnter ? { ...enter, ctrl: true } : enter, action: plain }, ...other, { key: escape, action: 'stop' }]
}

/**
 * Format the hints for the editor owned by DSH.
 * @param phase - Session state.
 * @param readiness - model availability.
 * @param enterKeys - what each Enter does while a turn runs.
 * @param isHandedOver - whether somebody else answers it.
 * @returns ordered labels and chords.
 */
export function hintOf(phase: Phase, readiness: Snapshot['readiness'], enterKeys: EnterKeys, isHandedOver: boolean): Hint {
  if (phase === 'idle') return { placeholder: 'live', parts: [] }
  if (phase === 'running' || phase === 'awaiting') {
    if (isHandedOver && enterKeys.modEnter) return { placeholder: 'live', parts: [
      { key: { ...enter, ctrl: true }, action: 'queueFor' }, { key: escape, action: 'stop' },
    ] }
    return { placeholder: 'live', parts: isHandedOver ? COMPOSER_KEYS.handover : runningKeys(enterKeys) }
  }
  if (readiness === 'ready' && enterKeys.modEnter) return { placeholder: 'draft', parts: [
    { key: { ...enter, ctrl: true }, action: 'send' }, { key: enter, action: 'newline' },
  ] }
  if (readiness === 'ready') return { placeholder: 'draft', parts: COMPOSER_KEYS.draft }
  const action = readiness === 'loading' ? 'cliLoading' : 'cliMissing'
  return { placeholder: 'draft', parts: [{ key: null, action }] }
}
