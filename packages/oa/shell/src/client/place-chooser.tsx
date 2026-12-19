/**
 * The chooser of a place among the cards something is open in (S11 2.10「去哪一张」, S12 5.1「已经开着」): a head, the
 * places grouped by canvas, each row numbered with the tab's glyph, its name, where the card is and how it is drawn, an
 * optional last row after a line, and the keys at the foot. It only draws: every word comes from the caller, and the
 * caller owns the keys and what a pick does.
 * @module
 */
import type { CSSProperties } from 'react'
import { CanvasSquare } from '@openatelier/ui-brand/client/canvas-square'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import css from './PlaceChooser.module.css'

/** The head's icon: the same content in several cards (S12 6.1). */
const HEAD_ICON = 'sync-cards'
const HEAD_ICON_SIZE = 14
const ROW_ICON_SIZE = 14

/** One place, in the caller's words. */
export interface PlaceChoiceRow {
  readonly glyph: IconName
  readonly name: string
  /** Where the card is (「左边 · 第 2 个页签」). */
  readonly where: string
  /** How it is drawn now (「正在看」「在屏幕外」); empty for none. */
  readonly state: string
}

/** The places on one canvas, under its square and name. */
export interface PlaceChoiceGroup {
  readonly canvas: { readonly name: string; readonly color: ProjectColorName }
  /** 「当前画布」, or「会先切过去」. */
  readonly note: string
  readonly rows: readonly PlaceChoiceRow[]
}

/** One key at the foot and what it does: 「1～3 选」「↩ 去」「Esc 不去」. */
export interface PlaceChooserKey {
  readonly keys: string
  readonly label: string
}

/** What the chooser draws and what it tells the caller. */
export interface PlaceChooserProps {
  readonly head: string
  readonly sub: string
  readonly groups: readonly PlaceChoiceGroup[]
  /** One more choice after a line, numbered after the places (「新建卡片打开」). */
  readonly extra?: PlaceChoiceRow
  /** The choice selected, counted from 0 across the groups and then `extra`. */
  readonly selected: number
  readonly foot: readonly PlaceChooserKey[]
  /** The data attributes the chooser and each choice (valued with its index) carry, for its caller to find them by. */
  readonly marks: { readonly chooser: string; readonly choice: string }
  /** Where the caller places it. */
  readonly className?: string
  readonly style?: CSSProperties | undefined
  /** @param index - the choice the pointer moved onto. */
  readonly onSelect: (index: number) => void
  /** @param index - the choice clicked. */
  readonly onPick: (index: number) => void
}

/**
 * @param props - the head, the groups, the choice selected, the foot and what the pointer does.
 * @returns the chooser.
 */
export function PlaceChooser({ head, sub, groups, extra, selected, foot, marks, className, style, onSelect, onPick }: PlaceChooserProps) {
  const starts = groups.reduce<number[]>((firsts, group, at) => [...firsts, (firsts[at] ?? 0) + group.rows.length], [0])
  const extraIndex = starts.at(-1) ?? 0
  const row = (choice: PlaceChoiceRow, index: number) => <ChoiceRow
    key={index}
    choice={choice}
    index={index}
    isSelected={index === selected}
    mark={marks.choice}
    onSelect={onSelect}
    onPick={onPick}
  />
  return <div
    ref={followScrolling}
    className={className === undefined ? `${css.chooser} ${QUIET_SCROLL_CLASS}` : `${css.chooser} ${QUIET_SCROLL_CLASS} ${className}`}
    style={style}
    role='dialog'
    aria-label={head}
    {...{ [marks.chooser]: '' }}
  >
    <div className={css.head}>
      <Icon name={HEAD_ICON} size={HEAD_ICON_SIZE} className={css.headIcon} />
      <span>{head}</span>
      <small className={css.sub}>{sub}</small>
    </div>
    {groups.map((group, at) => [
      <div key={`canvas-${String(at)}`} className={css.canvas}>
        <CanvasSquare color={group.canvas.color} size='chip' />
        <b>{group.canvas.name}</b>
        <small className={css.sub}>{group.note}</small>
      </div>,
      ...group.rows.map((choice, offset) => row(choice, (starts[at] ?? 0) + offset)),
    ])}
    {extra !== undefined && <>
      <div className={css.separator} />
      {row(extra, extraIndex)}
    </>}
    <div className={css.foot}>
      {foot.map(key => <span key={key.keys}><kbd className={css.key}>{key.keys}</kbd>{key.label}</span>)}
    </div>
  </div>
}

/** One choice: its number, the glyph, the name and where it is, and how it is drawn. */
function ChoiceRow({ choice, index, isSelected, mark, onSelect, onPick }: {
  readonly choice: PlaceChoiceRow
  readonly index: number
  readonly isSelected: boolean
  readonly mark: string
  readonly onSelect: (index: number) => void
  readonly onPick: (index: number) => void
}) {
  return <div
    className={css.row}
    aria-current={isSelected ? 'true' : undefined}
    data-selected={isSelected ? '' : undefined}
    {...{ [mark]: index }}
    onPointerMove={isSelected ? undefined : () => { onSelect(index) }}
    // The chooser never takes the keyboard from where the caller keeps it (the search field, the notice center).
    onPointerDown={(event) => { event.preventDefault() }}
    onClick={() => { onPick(index) }}
  >
    <span className={css.number}>{index + 1}</span>
    <span className={css.glyph}><Icon name={choice.glyph} size={ROW_ICON_SIZE} /></span>
    <span className={css.text}><b>{choice.name}</b><small>{choice.where}</small></span>
    <span className={css.state}>{choice.state}</span>
  </div>
}
