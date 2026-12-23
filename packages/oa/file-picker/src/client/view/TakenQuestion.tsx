/** What to do when a name is taken, over the dialog it is about. */
import { useCallback, useRef, type MouseEvent, type ReactNode } from 'react'
import { Button, useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TakenAnswer } from '../model/changes.ts'
import type { Picker } from '../model/picker.ts'
import type { PickerTranslate } from './words.ts'
import css from './picker.module.css'

/** The last is the one that loses nothing, and has the keyboard. */
const ANSWERS: readonly TakenAnswer[] = ['stop', 'replace', 'keep-both']

/**
 * Ask.
 * @param props - the name, the picker, and the dictionary.
 * @returns the question; Escape stops.
 */
export function TakenQuestion({ name, picker, t }: {
  readonly name: string
  readonly picker: Pick<Picker, 'answer'>
  readonly t: PickerTranslate
}): ReactNode {
  const box = useRef<HTMLDivElement>(null)
  useModalLayer(box, true, () => { picker.answer('stop') })
  const choose = useCallback((event: MouseEvent<HTMLButtonElement>): void => {
    picker.answer(event.currentTarget.value as TakenAnswer)
  }, [picker])
  const title = t('taken.title', { name })
  return (
    <div className={css.veil}>
      <div ref={box} className={css.question} role="alertdialog" aria-modal="true" aria-label={title} tabIndex={-1} data-oa-picker-taken>
        <h3>{title}</h3>
        <p>{t('taken.body')}</p>
        <div>
          {ANSWERS.map(each => (
            <Button key={each} size="sm" variant={each === 'keep-both' ? 'primary' : 'outline'} value={each} onClick={choose}
              {...each === 'keep-both' ? { 'data-modal-autofocus': '' } : {}}>{t(`taken.${each}`)}</Button>
          ))}
        </div>
      </div>
    </div>
  )
}
