/** The question a page asks before it does something: a box over the whole settings. */
import { useRef, type MouseEvent, type ReactNode } from 'react'
import { useModalLayer } from '../primitives/use-modal-layer.ts'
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
  /** What confirming does cannot be taken back: its button is red. */
  readonly isDanger?: boolean
  /** How wide the box is: 440 px, `pictures` for ones side by side (460 px), or `lists` for what an answer does, line by line (500 px). */
  readonly holds?: 'words' | 'pictures' | 'lists'
  /** Escape and a press outside the box cancel as well; one function for as long as the question is asked. */
  readonly onCancel: () => void
  /** Its `nativeEvent` is the press itself, which who manages plugins has to show. */
  /** It cannot be confirmed now. */
  readonly isConfirmDisabled?: boolean
  readonly onConfirm: (event: MouseEvent<HTMLButtonElement>) => void
}

/**
 * Ask a question over the settings.
 * @param props - the question and its answers.
 * @returns the box and the shade behind it.
 */
export function SettingsQuestion({
  title, children, cancelLabel, confirmLabel, startsOn = 'cancel', isDanger = false, holds = 'words', isConfirmDisabled = false, onCancel, onConfirm,
}: SettingsQuestionProps) {
  const box = useRef<HTMLDivElement>(null)
  useModalLayer(box, onCancel)
  const start = { 'data-oa-autofocus': '' }
  return <div className={css.question}>
    <div className={css.questionShade} aria-hidden="true" onClick={onCancel} />
    <div ref={box} role="alertdialog" aria-modal="true" aria-label={title} data-holds={holds}>
      <div>
        <h2>{title}</h2>
        {children}
      </div>
      <div className={css.answers}>
        <SettingsButton {...startsOn === 'cancel' ? start : {}} onClick={onCancel}>{cancelLabel}</SettingsButton>
        <SettingsButton isPrimary={!isDanger} isDanger={isDanger} {...startsOn === 'confirm' ? start : {}}
          disabled={isConfirmDisabled} onClick={onConfirm}>{confirmLabel}</SettingsButton>
      </div>
    </div>
  </div>
}
