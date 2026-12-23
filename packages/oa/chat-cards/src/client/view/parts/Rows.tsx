/** Lines one under the other, each opening in place: the checks of a pull request, the steps of a job. */
import { useCallback, useState, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LinkMark, StateMark, type CardState } from './marks.tsx'
import css from './parts.module.css'

/** One line. */
export interface RowItem {
  readonly id: string
  readonly state: CardState
  readonly name: string
  /** Between the sign and the name, such as an {@link Avatar}. */
  readonly lead?: ReactNode
  /** Beside the name, in the state's color when it needs attention. */
  readonly note?: string
  /** On the right, such as how long it took. */
  readonly side?: ReactNode
  /** Open at first. */
  readonly isOpen?: boolean
  /** Shown when the line is open; without it the line does not open. */
  readonly body?: ReactNode
  /** For a line without a body: pressing it opens a page. */
  readonly onOpenPage?: () => void
}

function Row({ item, isOpen, onToggle }: { item: RowItem; isOpen: boolean; onToggle: (id: string, isOpen: boolean) => void }): ReactNode {
  const { id, state, name, lead, note, side, body, onOpenPage } = item
  const press = useCallback(() => { onToggle(id, !isOpen) }, [id, isOpen, onToggle])
  const line = (
    <>
      <StateMark state={state} size={20} />
      {lead}
      <span className={css.rowText}><b>{name}</b>{note !== undefined && <small className={css[`${state}Text`]}>{note}</small>}</span>
      {side !== undefined && <em>{side}</em>}
    </>
  )
  if (body === undefined && onOpenPage !== undefined) return (
    <li data-row-state={state}><button type="button" className={css.rowHead} onClick={onOpenPage}>{line}{LinkMark}</button></li>
  )
  if (body === undefined) return <li data-row-state={state}><div className={css.rowHead}>{line}</div></li>
  return (
    <li data-row-state={state} className={clsx(isOpen && css.open)}>
      <button type="button" className={css.rowHead} aria-expanded={isOpen} onClick={press}>
        {line}<IconChevronDownOutlineRegular size={16} />
      </button>
      {isOpen && <div className={css.rowBody}>{body}</div>}
    </li>
  )
}

/**
 * Draw the lines. ↑ and ↓ go from one to the next, Esc closes the one the keyboard is on.
 * @param props.items - the lines.
 * @param props.isLinked - whether a rail joins them, as steps that follow each other.
 * @returns the list.
 */
export function Rows({ items, isLinked = false }: { items: readonly RowItem[]; isLinked?: boolean }): ReactNode {
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map())
  const toggle = useCallback((id: string, isOpen: boolean) => { setOpened(current => new Map(current).set(id, isOpen)) }, [])
  const onKey = useCallback((event: KeyboardEvent<HTMLUListElement>) => {
    const heads = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > li > button')]
    const at = heads.indexOf(event.target as HTMLButtonElement)
    if (at === -1) return
    if (event.key === 'ArrowDown') heads[at + 1]?.focus()
    else if (event.key === 'ArrowUp') heads[at - 1]?.focus()
    else if (event.key === 'Escape' && heads[at]?.ariaExpanded === 'true') heads[at].click()
    else return
    event.preventDefault()
    event.stopPropagation()
  }, [])
  return (
    <ul className={clsx(css.rows, isLinked && css.linked)} onKeyDown={onKey}>
      {items.map(item => <Row key={item.id} item={item} isOpen={opened.get(item.id) ?? item.isOpen ?? false} onToggle={toggle} />)}
    </ul>
  )
}
