/**
 * One notice in the center (S11 2.7): its kind's square, what happened and when, the summary, where it came from, and
 * its buttons. Pointed at, the time gives way to 「标为已读」「清掉」; a press on the row opens it.
 * @module
 */
import type { MouseEvent } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeTime } from '@openatelier/shell/client/relative-time'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { NoticeKey, NoticeView } from '../../contract.ts'
import { needsUser } from './center-groups.ts'
import css from './NoticeCenter.module.css'

type Copy = PropsLocale<'oaNoticeCenter'>

/** The kind's icon in its square (.nrow .ki .ic). */
const KIND_ICON_SIZE = 14
/** The hover buttons' icons (.nrow .hov .hb .ic). */
const HOVER_ICON_SIZE = 14
/** The sync badge's icon (S12 6.1, .sync .ic). */
const SYNC_ICON_SIZE = 11
/** A Session open in more than this many cards gets the sync badge. */
const MOST_CARDS_UNMARKED = 1

const WEEKDAY_KEYS = [
  'time.weekday.0', 'time.weekday.1', 'time.weekday.2', 'time.weekday.3', 'time.weekday.4', 'time.weekday.5', 'time.weekday.6',
] as const

/** Month and day are written with two digits, as the Sessions panel writes them. */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * @param t - the copy.
 * @param at - when the notice was posted or last changed.
 * @param now - current epoch ms.
 * @returns the time at the row's right, in the center's words (「刚刚」「2 分钟前」).
 */
function timeWords(t: Copy['t'], at: number, now: number): string {
  const time = relativeTime(at, now)
  switch (time.kind) {
    case 'now': return t('time.now')
    case 'minutes': return t('time.minutes', { n: time.n })
    case 'hours': return t('time.hours', { n: time.n })
    case 'yesterday': return t('time.yesterday')
    case 'weekday': return t(WEEKDAY_KEYS[time.day] ?? 'time.weekday.0')
    case 'date': return `${twoDigits(time.month)}-${twoDigits(time.day)}`
    case 'fullDate': return `${String(time.year)}-${twoDigits(time.month)}-${twoDigits(time.day)}`
  }
}

/** What a row can do: open its notice, mark it read, clear it, press one of its buttons. */
export interface RowActions {
  readonly onOpen: (key: NoticeKey, row: HTMLElement) => void
  readonly onMarkRead: (key: NoticeKey) => void
  readonly onClear: (key: NoticeKey) => void
  readonly onAction: (key: NoticeKey, actionId: string) => void
}

/**
 * @param props - the notice, the time now, the copy and what the row does.
 * @returns the row.
 */
export function NoticeRow({ notice, now, t, onOpen, onMarkRead, onClear, onAction }: {
  readonly notice: NoticeView
  readonly now: number
} & RowActions & Copy) {
  const isWaiting = needsUser(notice)
  const stop = (event: MouseEvent, run: () => void) => {
    // The row's own buttons answer here; the row itself would open the notice.
    event.stopPropagation()
    run()
  }
  return <div
    role='listitem'
    className={css.row}
    data-tone={notice.tone}
    data-read={notice.isRead ? '' : undefined}
    data-waiting={isWaiting ? '' : undefined}
    data-oa-notice-row={notice.key}
    onClick={(event) => { onOpen(notice.key, event.currentTarget) }}
  >
    <span className={css.kind}><Icon name={notice.icon} size={KIND_ICON_SIZE} /></span>
    <span className={css.titleLine}>
      <b className={css.rowTitle}>{notice.title}</b>
      <span className={css.event}>{notice.event}</span>
    </span>
    <span className={css.time}>{timeWords(t, notice.time, now)}</span>
    <span className={css.hoverButtons}>
      {!notice.isRead && <Tooltip label={t('row.markRead')} side='top'>
        <button type='button' aria-label={t('row.markRead')} onClick={(event) => { stop(event, () => { onMarkRead(notice.key) }) }}>
          <Icon name='actions/checked' size={HOVER_ICON_SIZE} />
        </button>
      </Tooltip>}
      {!isWaiting && <Tooltip label={t('row.clear')} side='top'>
        <button type='button' aria-label={t('row.clear')} onClick={(event) => { stop(event, () => { onClear(notice.key) }) }}>
          <Icon name='general/close' size={HOVER_ICON_SIZE} />
        </button>
      </Tooltip>}
    </span>
    {notice.summary !== undefined && <span className={css.summary}>{notice.summary}</span>}
    <RowSource notice={notice} t={t} />
    {notice.actions.length > 0 && <span className={css.actions}>
      {notice.actions.map(action => <button
        key={action.id}
        type='button'
        className={css.actionButton}
        onClick={(event) => { stop(event, () => { onAction(notice.key, action.id) }) }}
      >{action.label}</button>)}
    </span>}
  </div>
}

/**
 * Where a notice came from (S11 2.7 third line): the canvas's color and name, the kind of tab, and the sync badge when its
 * Session is open in several cards.
 * @param props - the notice and the copy.
 * @returns the line, or nothing when there is nothing to say.
 */
function RowSource({ notice, t }: { readonly notice: NoticeView } & Copy) {
  const { canvas, sourceKindName, cardCount } = notice
  const hasCards = cardCount > MOST_CARDS_UNMARKED
  if (canvas === undefined && sourceKindName === undefined && !hasCards) return null
  return <span className={css.source}>
    {canvas !== undefined && <span className={css.canvas}>
      <span className={css.canvasColor} style={{ background: canvas.color }} />
      {canvas.name}
    </span>}
    {sourceKindName !== undefined && <span>{sourceKindName}</span>}
    {hasCards && <span className={css.sync} aria-label={t('row.cards', { count: cardCount })}>
      <Icon name='sync-cards' size={SYNC_ICON_SIZE} />
      {cardCount}
    </span>}
  </span>
}
