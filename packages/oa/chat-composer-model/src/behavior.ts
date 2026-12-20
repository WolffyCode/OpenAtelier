/** Editor gestures and toolbar policies shared by all surfaces. */
import type { Chosen, Hint, Phase, Snapshot } from './types.ts'

const LIMIT = { advanced: 600, cli: 545, mode: 460, supplier: 405, hideStrength: 260, strength: 350, columns: 610 }

/**
 * Choose visible content. Text measurement belongs to the layout engine.
 * @param width - inner composer width.
 * @param chosen - current toolbar values.
 * @returns display decisions including the only shrinkable name.
 */
export function composerLayout(width: number, chosen: Chosen | null): {
  isSingle: boolean
  showAdvancedName: boolean
  showCliName: boolean
  showModeName: boolean
  showSupplier: boolean
  strength: 'hidden' | 'bars' | 'full'
  ellipsis: 'model'
} {
  const problem = chosen?.supplier.kind === 'warning' || chosen?.supplier.kind === 'missing'
  let strength: 'hidden' | 'bars' | 'full' = 'hidden'
  if (width > LIMIT.hideStrength && chosen && !chosen.isModelLoading && chosen.strengths.length > 0) {
    strength = width <= LIMIT.strength ? 'bars' : 'full'
  }
  return {
    isSingle: width < LIMIT.columns, showAdvancedName: width > LIMIT.advanced,
    showCliName: width > LIMIT.cli, showModeName: width > LIMIT.mode,
    showSupplier: problem || width > LIMIT.supplier, strength, ellipsis: 'model' as const,
  }
}

const enter = { key: 'Enter' }
const escape = { key: 'Escape' }

/** Default shortcuts and their hint text share the same binding. */
export const COMPOSER_KEYS = {
  draft: [
    { key: enter, action: 'send', text: '发送' },
    { key: { ...enter, shift: true }, action: null, text: '换行' },
  ],
  running: [
    { key: enter, action: 'steer', text: '插话' },
    { key: { ...enter, ctrl: true }, action: 'queue', text: '排队' },
    { key: escape, action: 'stop', text: '停止' },
  ],
  pending: [
    { key: enter, action: 'approve', text: '同意' },
    { key: escape, action: 'reject', text: '拒绝' },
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
    return { placeholder: 'pending', parts: [...COMPOSER_KEYS.pending, { key: null, text: '打字发出 = 拒绝并说明' }] }
  }
  if (phase === 'idle') return { placeholder: 'live', parts: [] }
  if (phase === 'running') return { placeholder: 'live', parts: COMPOSER_KEYS.running }
  if (readiness === 'ready') return { placeholder: 'draft', parts: COMPOSER_KEYS.draft }
  const text = readiness === 'loading' ? 'CLI 加载中，好了就能发' : '先装好并登录一个 CLI，才能发'
  return { placeholder: 'draft', parts: [{ key: null, text }] }
}
