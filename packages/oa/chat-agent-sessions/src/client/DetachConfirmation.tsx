/** The conversation tree and the subagent list ask the same question before separating a child. */
import { useEffect, useRef } from 'react'

/** Ask before changing the parent relationship. Escape leaves it intact. */
export function DetachConfirmation({ prompt, impact, action, cancel, onCancel, onConfirm, styles, busy }: {
  readonly prompt: string
  readonly impact: string
  readonly action: string
  readonly cancel: string
  readonly onCancel: () => void
  readonly onConfirm: () => void
  readonly styles: Readonly<Record<string, string>>
  readonly busy?: boolean
}) {
  const primary = useRef<HTMLButtonElement>(null)
  useEffect(() => { primary.current?.focus() }, [])
  return <div className={styles.footer} role="group" aria-label={prompt} onKeyDown={(event) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    if (!busy) onCancel()
  }}>
    <span className={styles.bannerText}>{prompt}<span className={styles.work}>{impact}</span></span>
    <button ref={primary} type="button" className={styles.bannerAction} disabled={busy} onClick={onConfirm}>{action}</button>
    <button type="button" className={styles.bannerAction} disabled={busy} onClick={onCancel}>{cancel}</button>
  </div>
}
