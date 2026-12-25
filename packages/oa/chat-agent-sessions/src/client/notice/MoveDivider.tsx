/** The line where somebody else went on with a conversation. Pressed, it says who it was, and what they were told of it. */
import { useCallback, useId, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import type { MoveTold } from './notice.ts'
import css from './MoveDivider.module.css'

const MARK_PX = 14
const CHEVRON_PX = 12

/**
 * Draw where the conversation went on with somebody else.
 * @param props - the line's words and the copy of this package.
 * @returns the line, with its details while it is open.
 */
export function MoveDivider({ title, move, t }: { readonly title: string; readonly move: MoveTold } & PropsLocale<'oaAgentSessions'>) {
  const [isOpen, setOpen] = useState(false)
  const toggle = useCallback(() => { setOpen(open => !open) }, [])
  const id = useId()
  const { icon, from, to, itemCount, isShortened } = move
  const left = t(isShortened ? 'move.leftShortened' : 'move.left')
  return <div className={css.divider} data-oa-move="">
    <div className={css.row}>
      <button type="button" className={css.caption} aria-expanded={isOpen} aria-controls={id} onClick={toggle}>
        <CliMark cliId={icon} size={MARK_PX} /><span>{title}</span>
        <Icon name="lucide/chevron-down" size={CHEVRON_PX} />
      </button>
    </div>
    {isOpen && <dl id={id} className={css.details}>
      {from !== '' && to !== '' && <><dt>{t('move.who')}</dt><dd>{from} → {to}</dd></>}
      <dt>{t('move.taken')}</dt><dd>{t('move.takenItems', { count: String(itemCount) })}</dd>
      <dt>{t('move.notTaken')}</dt><dd>{left}</dd>
    </dl>}
  </div>
}

/**
 * Draw that a message is taking the conversation to somebody else.
 * @param props - what it says.
 * @returns the line.
 */
export function MovingDivider({ title }: { readonly title: string }) {
  return <div className={css.divider} role="status" data-oa-moving="">
    <div className={css.row}><span className={css.caption}><i className={css.spinner} aria-hidden="true" /><span>{title}</span></span></div>
  </div>
}
