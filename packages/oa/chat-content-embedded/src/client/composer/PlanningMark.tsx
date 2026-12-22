/** Says on the toolbar that the agent plans first, as DSH's own plan chip does for its sessions. */
import { useCallback } from 'react'
import { IconCloseCircleFillRegular, IconPlanOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AgentSwitch, ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { useWords } from './locales.ts'
import css from './PlanningMark.module.css'

const ICON_SIZE = 14

/**
 * Find the switch that has the agent plan first.
 * @param snapshot - what the composer shows.
 * @returns the switch while it is on.
 */
export function planningIn({ switches }: Pick<Snapshot, 'switches'>): AgentSwitch | undefined {
  return switches.find(({ category, currentValue }) => category === 'planning' && currentValue === true)
}

/**
 * Show that planning is on, and turn it off when pressed.
 * @param props - the switches, their owner and whether the button has room for its name.
 * @returns the mark, or nothing while the agent does not plan.
 */
export function PlanningMark({ snapshot, model, showName }: { snapshot: Snapshot; model: ComposerModel; showName: boolean }) {
  const t = useWords()
  const planning = planningIn(snapshot)
  const id = planning?.id
  const turnOff = useCallback(() => { if (id !== undefined) model.setSwitch(id, false) }, [model, id])
  if (planning === undefined) return null
  const words = t('planningOn', { name: planning.name })
  return <button type="button" className={css.mark} data-planning="" aria-label={words} title={words}
    disabled={snapshot.isSaving || snapshot.isChangingDirectory} onClick={turnOff}>
    <IconPlanOutlineRegular className={css.rest} size={ICON_SIZE} />
    <IconCloseCircleFillRegular className={css.close} size={ICON_SIZE} />
    {showName && planning.name}
  </button>
}
