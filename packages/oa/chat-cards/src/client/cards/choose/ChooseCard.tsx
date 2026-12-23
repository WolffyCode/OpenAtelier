/** Options side by side. Pressing a card picks it; its button, or Enter, takes it and sends that as the user. */
import { useCallback, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ChatCardProps } from '../../../contract.ts'
import { CardFrame, Skeleton, StateMark, Tile, type CardState, type TileHue } from '../../view/parts/index.ts'
import { optionIcon } from './icons.tsx'
import { chooseWords } from './locales.ts'
import { CHOOSE_CARD_ID, takenOption, takingMessage, type Choice, type ChoiceOption, type ChoicePoint } from './model.ts'
import css from './choose.module.css'

const HUES: readonly TileHue[] = ['blue', 'teal', 'violet', 'green']
const MAX_COLUMNS = 4
const SENTENCES = Object.values(chooseWords).map(words => words.taking)
const POINT_STATES: Readonly<Record<ChoicePoint['kind'], CardState>> = { good: 'passed', cost: 'warning', bad: 'failed' }
const STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

type ChooseProps = ChatCardProps<Choice, 'oaChooseCard'>

/**
 * Draw a choice.
 * @param props - the choice and what was said after it.
 * @returns the card.
 */
export function ChooseCard({ data, actions, laterMessages, t }: ChooseProps): ReactNode {
  const { question, detail, options, recommended } = data
  const [picked, setPicked] = useState<number>()
  const [sent, setSent] = useState<number>()
  const group = useRef<HTMLDivElement>(null)
  const taken = takenOption(options, laterMessages, SENTENCES) ?? sent
  const current = taken ?? picked ?? recommended
  const readyCount = options.filter(option => !option.isGrowing).length

  const take = useCallback((index: number) => {
    const option = options[index]
    if (option === undefined || option.isGrowing) return
    setSent(index)
    const giveBack = (): void => { setSent(undefined) }
    void actions.send(takingMessage(t('taking', { name: '{name}' }), option.name)).then((isSent) => { if (!isSent) giveBack() }, giveBack)
  }, [actions, options, t])

  const press = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (taken !== undefined || !(event.target instanceof Element)) return
    const card = event.target.closest<HTMLElement>('[data-option]')
    if (card === null) return
    const index = Number(card.dataset.option)
    if (event.target.closest('button') !== null) take(index)
    else if (index < readyCount) setPicked(index)
  }, [readyCount, take, taken])

  const key = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    const isShortcut = event.metaKey || event.ctrlKey || event.altKey
    if (taken !== undefined || isShortcut || readyCount === 0) return
    const step = STEPS[event.key]
    const digit = Number(event.key)
    const isOnButton = event.target instanceof Element && event.target.closest('button') !== null
    if (step !== undefined) moveTo(current === undefined ? 0 : (current + step + readyCount) % readyCount)
    else if (event.key !== ' ' && digit >= 1 && digit <= readyCount) moveTo(digit - 1)
    else if (event.key === 'Enter' && !isOnButton && current !== undefined) take(current)
    else return
    event.preventDefault()

    function moveTo(index: number): void {
      setPicked(index)
      group.current?.querySelector<HTMLElement>(`[data-option="${index}"]`)?.focus({ preventScroll: true })
    }
  }, [current, readyCount, take, taken])

  const columns: CSSProperties & Record<'--columns', number> = { '--columns': Math.min(Math.max(options.length, 1), MAX_COLUMNS) }
  return (
    <CardFrame cardId={CHOOSE_CARD_ID} isBare>
      <div className={css.heading}>
        {question === undefined ? <Skeleton /> : <h3>{question}</h3>}
        {detail !== undefined && <p>{detail}</p>}
      </div>
      <div ref={group} className={clsx(css.options, taken !== undefined && css.settled)} style={columns} role="radiogroup"
        aria-label={question} aria-disabled={taken !== undefined} onClick={press} onKeyDown={key}>
        {options.map((option, index) => (
          <OptionCard key={index} option={option} index={index} isCurrent={index === current} isRecommended={index === recommended}
            isTaken={index === taken} isSettled={taken !== undefined} isTabStop={index === (current ?? 0)} t={t} />
        ))}
      </div>
    </CardFrame>
  )
}

function OptionCard({ option, index, isCurrent, isRecommended, isTaken, isSettled, isTabStop, t }: {
  option: ChoiceOption
  index: number
  isCurrent: boolean
  isRecommended: boolean
  isTaken: boolean
  isSettled: boolean
  isTabStop: boolean
  t: ChooseProps['t']
}): ReactNode {
  const { name, summary, icon, value, unit, caption, rating, points, isGrowing } = option
  const heading = <div className={css.name}><Tile hue={HUES[index % HUES.length] ?? 'gray'}>{optionIcon(icon, name)}</Tile><b>{name}</b></div>
  if (isGrowing) return <div className={clsx(css.option, css.growing)} data-option={index} aria-busy="true">{heading}<Skeleton /></div>
  return (
    <div className={clsx(css.option, isCurrent && css.current, isRecommended && css.recommended)} data-option={index} role="radio"
      aria-checked={isCurrent} aria-label={name} tabIndex={isTabStop && !isSettled ? 0 : -1}>
      {isTaken && <em className={clsx(css.badge, css.taken)}><IconCheckOutlineRegular size={14} />{t('taken')}</em>}
      {isRecommended && !isTaken && !isSettled && <em className={css.badge}>{t('recommended')}</em>}
      {heading}
      <p className={css.summary}>{summary}</p>
      {value !== undefined && <div className={css.number}>
        <p className={clsx(rating !== undefined && css[rating])}><b>{value}</b>{unit !== undefined && <span>{unit}</span>}</p>
        {caption !== undefined && <small>{caption}</small>}
      </div>}
      {!isSettled && <button type="button" className={css.take} tabIndex={isCurrent ? 0 : -1}>{t('take')}</button>}
      {points.length > 0 && <ul className={css.points}>{points.map((point, at) => (
        <li key={at}><StateMark state={POINT_STATES[point.kind]} /><span>{point.text}</span></li>
      ))}</ul>}
    </div>
  )
}
