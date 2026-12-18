/**
 * The bell on the bars (S11 1.1, 2.1, 2.8): a count of the unread notices in the corner, amber when one needs the user;
 * a press opens or closes the notice center. A notice that rolls out comes out of it as one line toward the canvas:
 * along a top or bottom bar beside the bell, off a side bar across into the canvas with a tip pointing at the bell.
 * @module
 */
import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  BAR_ICON_BUTTON_ATTRIBUTE, BAR_SHOWN_WHILE_HIDDEN_ATTRIBUTE, towardCanvas, type BarButtonProps,
} from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { NoticeKey, NoticeRoll, UnreadCount } from '../../contract.ts'
import type { CenterPanelState } from './center-panel.ts'
import css from './Bell.module.css'
import type {} from './locales.ts'

type Copy = PropsLocale<'oaNoticeCenter'>

/** The bell's icon (S8), on the bars and where the shell lists the buttons. */
export const BELL_ICON = 'toolwindows/notifications'
/** Beyond this the count says 「99+」. */
const MOST_COUNTED = 99
/** A bar's start segment (the shell's Bars), where the line goes after the bell, toward the middle. */
const START_SEGMENT = '[data-segment="start"]'
/** How long the line takes to roll back into the bell (S11 2.8); it stays drawn that long after it goes. */
const ROLL_IN_MS = 140

/** What the bell injects: the center's toggle and state, the count and the line rolling out, and what it can do. */
export type BellInjected = {
  readonly toggleCenter: (anchor: HTMLElement) => void
  /** Open what the line says: its one notice, or the center off the bell for several. */
  readonly openRoll: (roll: NoticeRoll, bell: HTMLElement) => void
  /** Press one of the application's own notice's buttons, drawn on the line (S16:「重试」「重启后台」). */
  readonly runAction: (key: NoticeKey, actionId: string) => void
  readonly holdRoll: (isHeld: boolean) => void
  readonly hooks: {
    readonly unread: HostObservable<UnreadCount>
    readonly rolling: HostObservable<NoticeRoll | undefined>
    readonly centerPanel: HostObservable<CenterPanelState>
  }
}

/**
 * @param count - the unread count.
 * @returns what the badge says.
 */
function countLabel(count: number): string {
  return count > MOST_COUNTED ? `${String(MOST_COUNTED)}+` : String(count)
}

/**
 * Keep the line drawn while it rolls back in, after the model put it away.
 * @param roll - the line the model rolls out now.
 * @returns the line to draw, and whether it is rolling back in.
 */
function useRollingOut(roll: NoticeRoll | undefined): { readonly shown: NoticeRoll | undefined; readonly isLeaving: boolean } {
  const [last, setLast] = useState(roll)
  const [isLeaving, setIsLeaving] = useState(false)
  useLayoutEffect(() => {
    if (roll !== undefined) {
      setLast(roll)
      setIsLeaving(false)
      return undefined
    }
    setIsLeaving(true)
    const timer = setTimeout(() => {
      setLast(undefined)
      setIsLeaving(false)
    }, ROLL_IN_MS)
    return () => { clearTimeout(timer) }
  }, [roll])
  return { shown: roll ?? last, isLeaving: roll === undefined && last !== undefined && isLeaving }
}

/**
 * The bell and the line rolling out of it.
 * @param props - the bar's edge, the center, the count, the line and the copy.
 * @returns the bell.
 */
export function Bell({
  edge, t, toggleCenter, openRoll, runAction, holdRoll, useUnread, useRolling, useCenterPanel,
}: BarButtonProps & Copy & InjectFace<BellInjected>) {
  const unread = useUnread(value => value)
  const roll = useRolling(value => value)
  const isOpen = useCenterPanel(state => state.isOpen)
  const unit = useRef<HTMLSpanElement>(null)
  const bell = useRef<HTMLButtonElement>(null)
  const [isInStartSegment, setIsInStartSegment] = useState(false)
  // Along a bar the line goes toward the middle: before the bell in the bar's end segment, after it in the start one.
  useLayoutEffect(() => {
    const element = unit.current
    setIsInStartSegment(element !== null && element.closest(START_SEGMENT) !== null)
  }, [])
  const { shown, isLeaving } = useRollingOut(roll)
  const isSideBar = edge === 'left' || edge === 'right'
  const label = unread.count > 0 ? t('bell.unread', { count: unread.count }) : t('bell')
  const press = (event: MouseEvent<HTMLButtonElement>) => { toggleCenter(event.currentTarget) }
  const openShown = useCallback(() => {
    if (shown !== undefined && bell.current !== null) openRoll(shown, bell.current)
  }, [shown, openRoll])
  const line = shown === undefined || isOpen ? undefined : <RollLine
    roll={shown}
    isLeaving={isLeaving}
    t={t}
    onOpen={openShown}
    onAction={runAction}
    onHold={holdRoll}
  />
  return <span
    ref={unit}
    className={css.unit}
    data-edge={edge}
    data-side-bar={isSideBar ? '' : undefined}
    data-line-after={isInStartSegment ? '' : undefined}
  >
    {line}
    <Tooltip label={label} side={towardCanvas(edge)} disabled={isOpen || shown !== undefined}>
      <button
        ref={bell}
        type='button'
        {...{ [BAR_ICON_BUTTON_ATTRIBUTE]: '' }}
        className={css.bell}
        aria-label={label}
        aria-pressed={isOpen}
        data-oa-notice-bell=''
        onClick={press}
      >
        <Icon name={BELL_ICON} />
        {unread.count > 0 && <span className={css.badge} data-level={unread.hasAction ? 'action' : 'info'}>
          {countLabel(unread.count)}
        </span>}
      </button>
    </Tooltip>
  </span>
}

/**
 * One line out of the bell (S11 2.8): a dot, the card's name in bold, what happened, the summary as far as it fits, and
 * for one notice needing the user one button, its kind's `goLabel` (「去看看」 without one), going where the line goes.
 * The plugin's own buttons are drawn only in the center: an approval is read there before it is given. Several
 * notices come as 「n 条新通知」 and their names.
 * @param props - the line, whether it rolls back in, the copy and what it does.
 * @returns the line.
 */
function RollLine({ roll, isLeaving, t, onOpen, onAction, onHold }: {
  readonly roll: NoticeRoll
  readonly isLeaving: boolean
  readonly onOpen: () => void
  readonly onAction: (key: NoticeKey, actionId: string) => void
  readonly onHold: (isHeld: boolean) => void
} & Copy) {
  const [first] = roll.notices
  if (first === undefined) return null
  const isOne = roll.notices.length === 1
  const title = isOne ? first.title : t('roll.many', { count: roll.notices.length })
  const names = roll.notices.map(notice => notice.title).join(t('roll.separator'))
  const isOneAction = isOne && roll.level === 'action'
  // A plugin's notice gets the one button that opens it (S11 2.8); the application's own, its own buttons (S16).
  const appActions = isOneAction && first.isFromApp ? first.actions : []
  const hasGoButton = isOneAction && appActions.length === 0
  return <div
    role='status'
    className={css.line}
    data-level={roll.level}
    data-leaving={isLeaving ? '' : undefined}
    data-oa-notice-roll=''
    {...{ [BAR_SHOWN_WHILE_HIDDEN_ATTRIBUTE]: '' }}
    onPointerEnter={() => { onHold(true) }}
    onPointerLeave={() => { onHold(false) }}
    onClick={onOpen}
  >
    <span className={css.dot} />
    <b className={css.title}>{title}</b>
    {isOne && <span className={css.event}>{first.event}</span>}
    <span className={css.summary}>{isOne ? first.summary : names}</span>
    {hasGoButton && <button
      type='button'
      className={css.go}
      onClick={(event) => {
        // The press is the line's own: open the notice once, not again as it reaches the line.
        event.stopPropagation()
        onOpen()
      }}
    >{first.goLabel ?? t('row.goSee')}</button>}
    {appActions.map(action => <button
      key={action.id}
      type='button'
      className={css.go}
      onClick={(event) => {
        // The press answers here; the line itself would open the notice.
        event.stopPropagation()
        onAction(first.key, action.id)
      }}
    >{action.label}</button>)}
  </div>
}
