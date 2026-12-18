/**
 * One notice in the center (S11 2.7): its kind's square, what happened and when, the summary, where it came from, and
 * what the user can do there. Pointed at, the time gives way to 「标为已读」「清掉」; a press on the row opens it. An
 * approval offers its command to look at, and with it the wider yes; a question numbers its answers, which the number
 * keys press too; one just answered says what came of it. Older notices of the same Session fold under 「还有 n 条」.
 * @module
 */
import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeTime } from '@openatelier/shell/client/relative-time'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import type { MergedNotice, NoticeAction, NoticeKey, NoticeView } from '../../contract.ts'
import { needsUser } from './center-groups.ts'
import css from './NoticeCenter.module.css'
import type {} from './locales.ts'

type Copy = PropsLocale<'oaNoticeCenter'>

/** The kind's icon in its square (.nrow .ki .ic). */
const KIND_ICON_SIZE = 14
/** The hover buttons' icons (.nrow .hov .hb .ic). */
const HOVER_ICON_SIZE = 14
/** The sync badge's icon (S12 6.1, .sync .ic). */
const SYNC_ICON_SIZE = 11
/** The chevrons of 「还有 n 条」「看命令」「去看看 ›」 (.nmore .ic, .go .ic). */
const CHEVRON_SIZE = 12
/** A Session open in more than this many cards gets the sync badge. */
const MOST_CARDS_UNMARKED = 1
/** The answer the number keys reach: 1 to 9. */
const MOST_NUMBERED = 9
/** ⌘↩ answers an approval with its first button while the row has the keyboard (S11 2.7). */
const APPROVE_KEYCAP = '⌘↩'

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

/** A press on a row's own control answers there; the row itself would open the notice. */
function answeredHere(event: MouseEvent, run: () => void): void {
  event.stopPropagation()
  run()
}

/**
 * @param props - the notice, the time now, the copy and what the row does.
 * @returns the row, with its older notices under it once unfolded.
 */
export function NoticeRow({ notice, now, t, onOpen, onMarkRead, onClear, onAction }: {
  readonly notice: NoticeView
  readonly now: number
} & RowActions & Copy) {
  const [isCommandShown, setIsCommandShown] = useState(false)
  const [isUnfolded, setIsUnfolded] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const { key } = notice
  const showCommand = useCallback(() => { setIsCommandShown(isShown => !isShown) }, [])
  const openHere = useCallback(() => { if (row.current !== null) onOpen(key, row.current) }, [key, onOpen])
  const press = useCallback((action: NoticeAction) => { onAction(key, action.id) }, [key, onAction])
  const isWaiting = needsUser(notice)
  const isAmber = notice.level === 'action'
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pressed = keyedAction(notice, event)
    if (pressed === undefined && event.key !== 'Enter') return
    event.preventDefault()
    event.stopPropagation()
    if (pressed === undefined) onOpen(notice.key, event.currentTarget)
    else onAction(notice.key, pressed.id)
  }
  return <>
    <div
      ref={row}
      role='listitem'
      tabIndex={0}
      className={css.row}
      data-tone={notice.tone}
      data-read={notice.isRead ? '' : undefined}
      data-waiting={isWaiting ? '' : undefined}
      data-amber={isAmber ? '' : undefined}
      data-oa-notice-row={notice.key}
      onClick={(event) => { onOpen(notice.key, event.currentTarget) }}
      onKeyDown={keyDown}
    >
      <span className={css.kind}><Icon name={notice.icon} size={KIND_ICON_SIZE} /></span>
      <span className={css.titleLine}>
        <b className={css.rowTitle}>{notice.title}</b>
        <span className={css.event}>{notice.event}</span>
      </span>
      <span className={css.time}>{timeWords(t, notice.time, now)}</span>
      <span className={css.hoverButtons}>
        {!notice.isRead && <Tooltip label={t('row.markRead')} side='top'>
          <button type='button' aria-label={t('row.markRead')} onClick={(event) => { answeredHere(event, () => { onMarkRead(notice.key) }) }}>
            <Icon name='actions/checked' size={HOVER_ICON_SIZE} />
          </button>
        </Tooltip>}
        {!isWaiting && <Tooltip label={t('row.clear')} side='top'>
          <button type='button' aria-label={t('row.clear')} onClick={(event) => { answeredHere(event, () => { onClear(notice.key) }) }}>
            <Icon name='general/close' size={HOVER_ICON_SIZE} />
          </button>
        </Tooltip>}
      </span>
      {notice.summary !== undefined && <span className={css.summary}>{notice.summary}</span>}
      <RowSource notice={notice} t={t} />
      {notice.merged.length > 0 && <button
        type='button'
        className={css.more}
        aria-expanded={isUnfolded}
        onClick={(event) => { answeredHere(event, () => { setIsUnfolded(!isUnfolded) }) }}
      >
        <Icon name={isUnfolded ? 'general/chevronUp' : 'general/chevronDown'} size={CHEVRON_SIZE} />
        {isUnfolded ? t('row.less') : t('row.more', { count: notice.merged.length })}
      </button>}
      <RowAnswers
        notice={notice}
        now={now}
        isCommandShown={isCommandShown}
        showCommand={showCommand}
        open={openHere}
        press={press}
        t={t}
      />
    </div>
    {isUnfolded && notice.merged.map(older => <MergedRow key={older.key} notice={notice} older={older} now={now} t={t} />)}
  </>
}

/**
 * The button a key presses on a row with the keyboard: ⌘↩ an approval's first, 1～9 a question's answers.
 * @param notice - the row's notice.
 * @param event - the key.
 * @returns the button; undefined when the key presses none.
 */
function keyedAction(notice: NoticeView, event: KeyboardEvent): NoticeAction | undefined {
  if (!needsUser(notice)) return undefined
  const isApprove = notice.ask === 'approval' && event.key === 'Enter' && event.metaKey
  if (isApprove) return notice.actions[0]
  const number = Number(event.key)
  const isNumber = notice.ask === 'question' && Number.isInteger(number) && number >= 1 && number <= MOST_NUMBERED
  return isNumber && !event.metaKey && !event.ctrlKey && !event.altKey ? notice.actions[number - 1] : undefined
}

/**
 * What the user can do on the row (S11 2.7「在面板里直接做」), or what came of it once answered.
 * @param props - the notice, whether its command shows, and what the controls do.
 * @returns the controls; nothing for a notice without any.
 */
function RowAnswers({ notice, now, isCommandShown, showCommand, open, press, t }: {
  readonly notice: NoticeView
  readonly now: number
  readonly isCommandShown: boolean
  readonly showCommand: () => void
  readonly open: () => void
  readonly press: (action: NoticeAction) => void
} & Copy) {
  if (notice.isSettling && notice.outcome !== undefined) {
    return <span className={css.settled} role='status'>
      <Icon name='status/success' size={KIND_ICON_SIZE} />
      {t('row.settled', { outcome: notice.outcome, time: timeWords(t, notice.time, now) })}
    </span>
  }
  if (!needsUser(notice) || notice.actions.length === 0) return null
  const goTo = (label: string) => <button
    type='button'
    className={css.go}
    onClick={(event) => { answeredHere(event, open) }}
  >{label}<Icon name='general/chevronRight' size={CHEVRON_SIZE} /></button>
  const buttons = (keys: (index: number) => ReactNode) => notice.actions.map((action, index) => <button
    key={action.id}
    type='button'
    className={css.actionButton}
    data-primary={notice.ask === 'approval' && index === 0 ? '' : undefined}
    data-numbered={notice.ask === 'question' ? '' : undefined}
    onClick={(event) => { answeredHere(event, () => { press(action) }) }}
  >{notice.ask === 'question' && <span className={css.keycap}>{index + 1}</span>}{action.label}{keys(index)}</button>)
  if (notice.ask === 'question') {
    return <span className={css.actions}>{buttons(() => null)}{goTo(t('row.answer'))}</span>
  }
  if (notice.ask !== 'approval' || notice.command === undefined) return <span className={css.actions}>{buttons(() => null)}</span>
  if (!isCommandShown) {
    return <span className={css.actions}>
      {buttons(() => null)}
      <button type='button' className={css.go} aria-expanded={false} onClick={(event) => { answeredHere(event, showCommand) }}>
        <Icon name='general/chevronDown' size={CHEVRON_SIZE} />{t('row.command')}
      </button>
    </span>
  }
  // Looking at the command, the wider yes comes second (S11 2.7, 过目单 140): 「允许一次 ⌘↩」「这个会话都允许」「不行」.
  const [first, ...others] = notice.actions
  const shown = [first, notice.wider, ...others].filter(action => action !== undefined)
  return <span className={css.commandArea}>
    <code className={css.command}>
      {notice.command.cwd !== undefined && <span className={css.commandCwd}>{`${notice.command.cwd} ❯ `}</span>}
      {notice.command.text}
    </code>
    <span className={css.actions}>
      {shown.map((action, index) => <button
        key={action.id}
        type='button'
        className={css.actionButton}
        data-primary={index === 0 ? '' : undefined}
        onClick={(event) => { answeredHere(event, () => { press(action) }) }}
      >{action.label}{index === 0 && <span className={css.keycapInline}>{APPROVE_KEYCAP}</span>}</button>)}
      {goTo(t('row.goSee'))}
    </span>
  </span>
}

/**
 * An older notice of the same Session, unfolded under the newest (S11 2.7: 「还有 n 条」): drawn as a read row of the
 * same kind, what it said and when.
 * @param props - the newest notice, the older one, the time now and the copy.
 * @returns the row.
 */
function MergedRow({ notice, older, now, t }: {
  readonly notice: NoticeView
  readonly older: MergedNotice
  readonly now: number
} & Copy) {
  return <div
    role='listitem'
    className={css.row}
    data-tone={notice.tone}
    data-read={older.isRead ? '' : undefined}
    data-merged=''
    data-oa-notice-merged={older.key}
  >
    <span className={css.kind}><Icon name={notice.icon} size={KIND_ICON_SIZE} /></span>
    <span className={css.titleLine}>
      <b className={css.rowTitle}>{notice.title}</b>
      <span className={css.event}>{older.event}</span>
    </span>
    <span className={css.time}>{timeWords(t, older.time, now)}</span>
    {older.summary !== undefined && <span className={css.summary}>{older.summary}</span>}
    <RowSource notice={notice} t={t} />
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
      <span className={css.canvasColor} style={{ background: projectColorVar(canvas.color) }} />
      {canvas.name}
    </span>}
    {sourceKindName !== undefined && <span>{sourceKindName}</span>}
    {hasCards && <span className={css.sync} aria-label={t('row.cards', { count: cardCount })}>
      <Icon name='sync-cards' size={SYNC_ICON_SIZE} />
      {cardCount}
    </span>}
  </span>
}
