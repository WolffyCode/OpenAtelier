/** A message the user wrote, cut short while it is long. */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { keepInPlace } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './MessageItem.module.css'

/** What shows of a long message. The stylesheet cuts it to the same height. */
const SHOWN_HEIGHT = 192
/** Two lines: a message only this much longer shows whole, since the button would take as much room as it saves. */
const SPARED_HEIGHT = 44

/**
 * Show the start of a long message, and the rest once the reader asks.
 * @param props - the message, and the words of the button.
 * @returns the message, with a button below it only when some of it would not show.
 */
export function LongMessage({ children, t }: { readonly children: ReactNode; readonly t: TranslateNS<'chat'> }) {
  const [isLong, setLong] = useState(false)
  const [isOpen, setOpen] = useState(false)
  const textRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const text = textRef.current
    if (text === null) return
    const measure = (): void => { setLong(text.scrollHeight > SHOWN_HEIGHT + SPARED_HEIGHT) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    // A find goes to words that may stand below the cut.
    const open = (): void => { setOpen(true) }
    text.addEventListener('beforematch', open)
    return () => {
      observer.disconnect()
      text.removeEventListener('beforematch', open)
    }
  }, [])
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Opening adds text above the button and closing takes it away. The reader looks at the start of what opened, but at
  // the button and what follows it when closing.
  const toggle = useCallback((): void => {
    keepInPlace(isOpen ? buttonRef.current : textRef.current, 'top', () => { setOpen(!isOpen) })
  }, [isOpen])
  const isCut = isLong && !isOpen
  return (
    <>
      <div ref={textRef} className={isCut ? css.cutMessage : undefined}>{children}</div>
      {isLong && (
        <button ref={buttonRef} type="button" className={css.wholeMessage} aria-expanded={isOpen} onClick={toggle}>
          {t(isOpen ? 'message.showLess' : 'message.showWhole')}
        </button>
      )}
    </>
  )
}
