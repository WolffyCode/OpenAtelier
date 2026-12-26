/** Above the draft: that somebody else goes on with the conversation, or that they could not. */
import { useCallback, type ReactNode } from 'react'
import type { ComposerModel, Handover } from '@openatelier/chat-composer-model'
import { cliColor, colorStyle } from '@openatelier/settings-models/client/looks'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import { tellOfTaker, useWords } from './locales.ts'
import css from './Handover.module.css'

const MARK_PX = 15

function StripButton({ isMain, isDisabled, onPress, children }: {
  readonly isMain?: boolean
  readonly isDisabled?: boolean
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  return <button type="button" className={css.button} data-main={isMain ? '' : undefined} disabled={isDisabled} onClick={onPress}>{children}</button>
}

type Props = { readonly handover: Handover; readonly model: ComposerModel }

/** It is still with the one before, and what was written is back in the composer. */
function Failed({ handover, model }: Props) {
  const t = useWords()
  const { from, reason, waiting, canTakeBack } = handover
  const isStuck = waiting !== undefined && !canTakeBack
  const again = useCallback(() => { model.retrySwitch() }, [model])
  const stay = useCallback(() => { model.cancelSwitch() }, [model])
  return <div className={css.strip} role="alert" data-oa-handover="failed" data-failed="" title={reason}>
    <i className={css.dot} />
    <p><b>{tellOfTaker('handover.unopened', handover, t)}</b><span>{t('handover.stillWith', { name: from })}</span></p>
    <div className={css.actions}>
      <StripButton isDisabled={isStuck} onPress={stay}>{t('handover.stay')}</StripButton>
      <StripButton isMain isDisabled={isStuck} onPress={again}>{t('handover.again')}</StripButton>
    </div>
  </div>
}

/** The message that takes the conversation there once the turn is over. */
function Waiting({ text, canTakeBack, model }: { readonly text: string; readonly canTakeBack: boolean; readonly model: ComposerModel }) {
  const t = useWords()
  const edit = useCallback(() => { model.changeWaiting('edit') }, [model])
  const remove = useCallback(() => { model.changeWaiting('remove') }, [model])
  return <div className={css.waiting} data-oa-handover-waiting="">
    <p title={text}>{text || t('handover.imagesOnly')}</p>
    <StripButton isDisabled={!canTakeBack} onPress={edit}>{t('handover.edit')}</StripButton>
    <StripButton onPress={remove}>{t('handover.remove')}</StripButton>
  </div>
}

/**
 * Tell of a conversation about to go to somebody else.
 * @param props - what is known of it and the composer's model.
 * @returns the line, and the message that waits below it.
 */
export function HandoverStrip(props: Props): ReactNode {
  const { handover, model } = props
  const t = useWords()
  const { phase, icon, tasks, stricterMode, waiting, canTakeBack } = handover
  const stay = useCallback(() => { model.cancelSwitch() }, [model])
  if (phase === 'failed') return <Failed {...props} />
  const isWaiting = waiting !== undefined
  const lost = [
    ...tasks > 0 ? [t('handover.tasks', { count: String(tasks) })] : [],
    ...stricterMode === undefined ? [] : [t('handover.mode', { mode: stricterMode })],
  ]
  const about = [t('handover.recent'), ...lost.length > 0 ? lost : [t('handover.noImages')]].join(t('handover.comma'))
  return <>
    <div className={css.strip} role="status" data-oa-handover={phase}>
      <span className={css.mark} style={colorStyle(cliColor(icon === undefined ? {} : { icon }))}>
        <CliMark cliId={icon} size={MARK_PX} />
      </span>
      <p><b>{tellOfTaker(phase === 'waiting' ? 'handover.afterTurn' : 'handover.next', handover, t)}</b><span>{about}</span></p>
      <div className={css.actions}>
        <StripButton isDisabled={isWaiting && !canTakeBack} onPress={stay}>{t('handover.stay')}</StripButton>
      </div>
    </div>
    {isWaiting && <Waiting text={waiting} canTakeBack={canTakeBack} model={model} />}
  </>
}
