/**
 * What stands before the address of a site whose certificate is not to be trusted, as in Chrome: a red word, and behind
 * it a small panel that says why and has the user warned of the site again.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import colors from './chrome-colors.module.css'
import css from './SiteWarning.module.css'

/** What {@link SiteWarning} draws. */
export interface SiteWarningProps {
  /** The user passed over the warning, so there is something to take back. */
  readonly isAccepted: boolean
  readonly onWarnAgain: () => void
  readonly t: TranslateNS<'oaBrowser'>
}

/**
 * Draw the warning before an address.
 * @param props - whether it can be taken back, and what does it.
 * @returns the word and its panel.
 */
export function SiteWarning({ isAccepted, onWarnAgain, t }: SiteWarningProps): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  useDismissOnOutsidePointer(root, isOpen, setOpen)
  // A press in the page of the tab is not heard here, but takes the keyboard out of the window's document.
  useEffect(() => {
    if (!isOpen) return
    const close = (): void => { setOpen(false) }
    window.addEventListener('blur', close)
    return () => { window.removeEventListener('blur', close) }
  }, [isOpen])
  const toggle = useCallback((): void => { setOpen(is => !is) }, [])
  const closeByKey = useCallback((event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !isOpen) return
    event.stopPropagation()
    setOpen(false)
  }, [isOpen])
  const warnAgain = useCallback((): void => {
    setOpen(false)
    onWarnAgain()
  }, [onWarnAgain])
  return (
    <div ref={root} className={`${css.root} ${colors.colors}`} onKeyDown={closeByKey}>
      <button type='button' className={css.word} aria-expanded={isOpen} onClick={toggle}>{t('insecure')}</button>
      {isOpen && (
        <div className={css.panel} role='dialog' aria-label={t('insecure.title')}>
          <p className={css.title}>{t('insecure.title')}</p>
          <p className={css.text}>{t('insecure.risk')}</p>
          {isAccepted && (
            <p className={css.text}>
              {t('insecure.accepted')}{' '}
              <button type='button' className={css.warnAgain} onClick={warnAgain}>{t('insecure.warnAgain')}</button>
            </p>
          )}
        </div>
      )}
    </div>
  )
}
