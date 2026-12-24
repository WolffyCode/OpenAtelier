/** A box that opens over the whole settings, for something with a form or a story of its own. */
import { useRef, type CSSProperties, type ReactNode } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './SettingsGallery.module.css'

/** The box. Its size and look are the page's, by `className`; it needs a position of its own. */
export interface SettingsDialogProps {
  /** What it is about, for assistive technology. */
  readonly label: string
  readonly className: string | undefined
  readonly style?: CSSProperties | undefined
  readonly closeLabel: string
  /** Escape and a press outside the box close it as well. */
  readonly onClose: () => void
  readonly children: ReactNode
}

/**
 * Draw the box, which has the keyboard to itself, and the shade behind it.
 * @param props - its words, look and content.
 * @returns the box.
 */
export function SettingsDialog({ label, className, style, closeLabel, onClose, children }: SettingsDialogProps) {
  const box = useRef<HTMLDivElement>(null)
  useModalLayer(box, true, onClose)
  return <div className={css.layer}>
    <div className={css.shade} aria-hidden="true" onClick={onClose} />
    <div ref={box} className={className} role="dialog" aria-modal="true" aria-label={label} style={style}>
      <button type="button" className={css.close} aria-label={closeLabel} onClick={onClose}><Icon name="lucide/x" size={16} /></button>
      {children}
    </div>
  </div>
}
