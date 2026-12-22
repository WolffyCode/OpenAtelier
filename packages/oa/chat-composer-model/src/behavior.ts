/** Editor gestures and toolbar policies shared by all surfaces. */
import type { Chosen, Hint, Phase, Snapshot } from './types.ts'

const LIMIT = { advanced: 600, cli: 545, mode: 460, supplier: 405, hideStrength: 260, strength: 350, columns: 626 }

/** What the mark of planning takes of the toolbar. */
const PLANNING_MARK = 30

/**
 * Choose visible content. Text measurement belongs to the layout engine.
 * @param width - inner composer width.
 * @param chosen - current toolbar values.
 * @param isPlanning - whether the toolbar also says that the agent plans first.
 * @returns display decisions including the only shrinkable name.
 */
export function composerLayout(width: number, chosen: Chosen | null, isPlanning = false): {
  isSingle: boolean
  isCompact: boolean
  showAdvancedName: boolean
  showCliName: boolean
  showModeName: boolean
  showSupplier: boolean
  strength: 'hidden' | 'bars' | 'full'
  ellipsis: 'model'
} {
  const problem = chosen?.supplier.kind === 'warning' || chosen?.supplier.kind === 'missing'
  const room = isPlanning ? width - PLANNING_MARK : width
  let strength: 'hidden' | 'bars' | 'full' = 'hidden'
  if (room > LIMIT.hideStrength && chosen && !chosen.isModelLoading && chosen.strengths.length > 0) {
    strength = room <= LIMIT.strength ? 'bars' : 'full'
  }
  return {
    isSingle: width < LIMIT.columns, isCompact: room <= LIMIT.hideStrength, showAdvancedName: room > LIMIT.advanced,
    showCliName: room > LIMIT.cli, showModeName: room > LIMIT.mode,
    showSupplier: problem || room > LIMIT.supplier, strength, ellipsis: 'model' as const,
  }
}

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
  pending: [
    { key: enter, action: 'approve' },
    { key: escape, action: 'reject' },
  ],
} as const

/**
 * Format the hints for the editor owned by DSH.
 * @param phase - Session state.
 * @param readiness - model availability.
 * @returns ordered labels and chords.
 */
export function hintOf(phase: Phase, readiness: Snapshot['readiness']): Hint {
  if (phase === 'awaiting') {
    return { placeholder: 'pending', parts: [...COMPOSER_KEYS.pending, { key: null, action: 'explain' }] }
  }
  if (phase === 'idle') return { placeholder: 'live', parts: [] }
  if (phase === 'running') return { placeholder: 'live', parts: COMPOSER_KEYS.running }
  if (readiness === 'ready') return { placeholder: 'draft', parts: COMPOSER_KEYS.draft }
  const action = readiness === 'loading' ? 'cliLoading' : 'cliMissing'
  return { placeholder: 'draft', parts: [{ key: null, action }] }
}
