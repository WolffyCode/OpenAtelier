/** Above the draft: that somebody else goes on with the conversation, or that they could not. */
import { useCallback, type ReactNode } from 'react'
import type { ComposerModel, Handover } from '@openatelier/chat-composer-model'
import { cliColor, colorStyle } from '@openatelier/settings-models/client/looks'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import type { ComposerHost } from './host.ts'
import { takerName, useWords } from './locales.ts'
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

type Props = { readonly handover: Handover; readonly model: ComposerModel; readonly takeStep: ComposerHost['takeStep'] }

/** It is still with the one before, and what was written is back in the composer. */
function Failed({ handover, model, takeStep }: Props) {
  const t = useWords()
  const { from, reason, signIn, waiting, canTakeBack } = handover
  const isStuck = waiting !== undefined && !canTakeBack
  const again = useCallback(() => {
    if (signIn === undefined) model.retrySwitch()
    else takeStep(signIn)
  }, [signIn, model, takeStep])
  const stay = useCallback(() => { model.cancelSwitch() }, [model])
  const why = signIn === undefined ? 'handover.unopened' : 'handover.signedOut'
  return <div className={css.strip} role="alert" data-oa-handover="failed" data-failed="" title={reason}>
    <i className={css.dot} />
    <p><b>{t(why, { name: takerName(handover, t) })}</b><span>{t('handover.stillWith', { name: from })}</span></p>
    <div className={css.actions}>
      <StripButton isDisabled={isStuck} onPress={stay}>{t('handover.stay')}</StripButton>
      <StripButton isMain isDisabled={signIn === undefined && isStuck} onPress={again}>
        {t(signIn === undefined ? 'handover.again' : 'step.signIn')}
      </StripButton>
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
 * @param props - what is known of it, the composer's model and the way to a sign-in.
 * @returns the line, and the message that waits below it.
 */
export function HandoverStrip(props: Props): ReactNode {
  const { handover, model } = props
  const t = useWords()
  const { phase, icon, tasks, stricterMode, waiting, canTakeBack } = handover
  const stay = useCallback(() => { model.cancelSwitch() }, [model])
  // The conversation itself says so from here on.
  if (phase === 'leaving') return null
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
      <p><b>{t(phase === 'waiting' ? 'handover.afterTurn' : 'handover.next', { name: takerName(handover, t) })}</b><span>{about}</span></p>
      <div className={css.actions}>
        <StripButton isDisabled={isWaiting && !canTakeBack} onPress={stay}>{t('handover.stay')}</StripButton>
      </div>
    </div>
    {isWaiting && <Waiting text={waiting} canTakeBack={canTakeBack} model={model} />}
  </>
}
