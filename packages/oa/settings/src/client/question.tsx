/** The question a page asks before it does something: a box over the whole settings. */
import { useRef, type ReactNode } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SettingsButton } from './buttons.tsx'
import css from './SettingsParts.module.css'

/** What is asked, and its answers. */
export interface SettingsQuestionProps {
  readonly title: string
  /** What the answer does: a sentence, or rows of the page's own. */
  readonly children: ReactNode
  readonly cancelLabel: string
  readonly confirmLabel: string
  /** The answer that has the keyboard at first, which ↩ gives; cancelling unless the user has just asked for the other. */
  readonly startsOn?: 'cancel' | 'confirm'
  /** A third answer, between the two, that gives something up: its words are red. */
  readonly other?: { readonly label: string; readonly run: () => void }
  /** What confirming does cannot be taken back: its button is red. */
  readonly isDanger?: boolean
  /** 460 px instead of 440, for pictures side by side. */
  readonly isWide?: boolean
  /** Escape and a press outside the box cancel as well; one function for as long as the question is asked. */
  readonly onCancel: () => void
  readonly onConfirm: () => void
}

/**
 * Ask a question over the settings.
 * @param props - the question and its answers.
 * @returns the box and the shade behind it.
 */
export function SettingsQuestion({ title, children, cancelLabel, confirmLabel, startsOn = 'cancel', other, isDanger = false, isWide = false, onCancel, onConfirm }: SettingsQuestionProps) {
  const box = useRef<HTMLDivElement>(null)
  useModalLayer(box, true, onCancel)
  const start = { 'data-modal-autofocus': '' }
  return <div className={css.question}>
    <div className={css.questionShade} aria-hidden="true" onClick={onCancel} />
    <div ref={box} role="alertdialog" aria-modal="true" aria-label={title} data-wide={isWide ? '' : undefined}>
      <div>
        <h2>{title}</h2>
        {children}
      </div>
      <div className={css.answers}>
        <SettingsButton {...startsOn === 'cancel' ? start : {}} onClick={onCancel}>{cancelLabel}</SettingsButton>
        {other !== undefined && <SettingsButton data-other="" onClick={other.run}>{other.label}</SettingsButton>}
        <SettingsButton isPrimary={!isDanger} isDanger={isDanger} {...startsOn === 'confirm' ? start : {}} onClick={onConfirm}>{confirmLabel}</SettingsButton>
      </div>
    </div>
  </div>
}
