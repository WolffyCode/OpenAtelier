/** Above the draft: that somebody else goes on with the conversation, or that they could not. */
import { useCallback, type ReactNode } from 'react'
import type { ComposerModel, Handover } from '@openatelier/chat-composer-model'
import { cliColor, colorStyle } from '@openatelier/settings-models/client/looks'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import { tellOfTaker, useWords } from './locales.ts'
import css from './Handover.module.css'

const MARK_PX = 15

function StripButton({ isMain, onPress, children }: {
  readonly isMain?: boolean
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  return <button type="button" className={css.button} data-main={isMain ? '' : undefined} onClick={onPress}>{children}</button>
}

type Props = { readonly handover: Handover; readonly model: ComposerModel }

/** It is still with the one before, and what was written is back in the composer. */
function Failed({ handover, model }: Props) {
  const t = useWords()
  const { from, reason } = handover
  const again = useCallback(() => { model.retrySwitch() }, [model])
  const stay = useCallback(() => { model.cancelSwitch() }, [model])
  return <div className={css.strip} role="alert" data-oa-handover="failed" data-failed="" title={reason}>
    <i className={css.dot} />
    <p><b>{tellOfTaker('handover.unopened', handover, t)}</b><span>{t('handover.stillWith', { name: from })}</span></p>
    <div className={css.actions}>
      <StripButton onPress={stay}>{t('handover.stay')}</StripButton>
      <StripButton isMain onPress={again}>{t('handover.again')}</StripButton>
    </div>
  </div>
}

/**
 * Tell of a conversation about to go to somebody else.
 * @param props - what is known of it and the composer's model.
 * @returns the line.
 */
export function HandoverStrip(props: Props): ReactNode {
  const { handover, model } = props
  const t = useWords()
  const { phase, icon, tasks, stricterMode } = handover
  const stay = useCallback(() => { model.cancelSwitch() }, [model])
  if (phase === 'failed') return <Failed {...props} />
  const lost = [
    ...tasks > 0 ? [t('handover.tasks', { count: String(tasks) })] : [],
    ...stricterMode === undefined ? [] : [t('handover.mode', { mode: stricterMode })],
  ]
  const about = [t('handover.recent'), ...lost.length > 0 ? lost : [t('handover.noImages')]].join(t('handover.comma'))
  return <div className={css.strip} role="status" data-oa-handover={phase}>
    <span className={css.mark} style={colorStyle(cliColor(icon === undefined ? {} : { icon }))}>
      <CliMark cliId={icon} size={MARK_PX} />
    </span>
    <p><b>{tellOfTaker('handover.next', handover, t)}</b><span>{about}</span></p>
    <div className={css.actions}>
      <StripButton onPress={stay}>{t('handover.stay')}</StripButton>
    </div>
  </div>
}
