/** Says on the toolbar that the agent plans first, as DSH's own plan chip does for its sessions. */
import { useCallback } from 'react'
import type { ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { useWords } from './locales.ts'
import css from './PlanningMark.module.css'

/**
 * Show that planning is on, and turn it off when pressed.
 * @param props - the switches and their owner.
 * @returns the mark, or nothing while the agent does not plan.
 */
export function PlanningMark({ snapshot, model }: { snapshot: Snapshot; model: ComposerModel }) {
  const t = useWords()
  const planning = snapshot.switches.find(entry => entry.category === 'planning' && entry.currentValue === true)
  const id = planning?.id
  const turnOff = useCallback(() => { if (id !== undefined) model.setSwitch(id, false) }, [model, id])
  if (planning === undefined) return null
  const words = t('planningOn', { name: t('planMode') })
  return <button type="button" className={css.mark} data-planning="" aria-label={words} title={words}
    disabled={snapshot.isSaving || snapshot.isChangingDirectory} onClick={turnOff}>
    {t('plan')}
  </button>
}
