/** The frame of a card, its heading, and the bar that shows how much of what there is. */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { StateMark, type CardState } from './marks.tsx'
import css from './parts.module.css'

/**
 * Frame a card. Everything in it measures its width by the conversation's card, not by the window.
 * @param props.cardId - the kind, for tests and styles of others.
 * @param props.isBare - whether the card stands in the reply without a border and a surface of its own.
 * @param props.children - the card.
 * @returns the frame.
 */
export function CardFrame({ cardId, isBare = false, children }: { cardId: string; isBare?: boolean; children: ReactNode }): ReactNode {
  return <div className={css.place} data-chat-card={cardId}><section className={clsx(!isBare && css.frame)}>{children}</section></div>
}

/** A number or a word under the title; without a state it is gray. */
export interface Fact { readonly text: string; readonly state?: CardState }

/** A part of a progress bar. */
export interface ProgressPart { readonly state: CardState; readonly count: number }

/**
 * Draw a bar whose parts are as long as their counts.
 * @param props.parts - the parts in order; empty ones are left out.
 * @returns the bar.
 */
export function ProgressBar({ parts }: { parts: readonly ProgressPart[] }): ReactNode {
  return (
    <div className={css.bar} aria-hidden="true">
      {parts.map(({ state, count }, index) => count > 0 && <i key={index} className={css[state]} style={{ flexGrow: count }} />)}
    </div>
  )
}

/**
 * Draw a card's heading. The title says the most important thing.
 * @param props.state - its sign.
 * @param props.sign - drawn in place of the state's sign, such as a tile.
 * @param props.title - the title.
 * @param props.facts - the line under it.
 * @param props.actions - the buttons on the right, below on a narrow card.
 * @param props.parts - the bar under it all; absent draws none.
 * @returns the heading.
 */
export function CardHead({ state, sign, title, facts = [], actions, parts }: {
  state: CardState
  sign?: ReactNode
  title: string
  facts?: readonly Fact[]
  actions?: ReactNode
  parts?: readonly ProgressPart[]
}): ReactNode {
  return (
    <header className={css.head}>
      <div className={css.headTop}>
        {sign ?? <StateMark state={state} size={36} />}
        <div className={css.headText}>
          <h4>{title}</h4>
          {facts.length > 0 && <p>{facts.map((fact, index) => (
            <span key={index} className={clsx(fact.state !== undefined && css[`${fact.state}Text`])}>{fact.text}</span>
          ))}</p>}
        </div>
        {actions !== undefined && <div className={css.headActions}>{actions}</div>}
      </div>
      {parts !== undefined && <ProgressBar parts={parts} />}
    </header>
  )
}
