/**
 * How a card shows its state (K9, K7; S7 第八节, S16 三): the chip on the selected tab, the mark on each tab,
 * the dot on 「⌄ n」, the light on the frame, and what stands in for the content when it cannot be shown live — the
 * strip at the foot of an offline or archived tab, the plate of one that cannot open, the skeleton of content still
 * loading. Every piece reads the canvas model's states (`CardStatusModel`), never a mounted body.
 * @module
 */
import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
} from 'react'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { CannotOpen, CardStatus, ReadOnlyStatus, TabStatus } from '../../contract.ts'
import type { CardId, ComponentId } from '../../types.ts'
import { isMarkedKind, mostUrgent, type UnmarkedKind } from '../card-status.ts'
import type { CanvasLocaleKey } from '../locales.ts'
import type { StageController } from '../stage.ts'
import css from './Canvas.module.css'
import type { CardContext } from './CardContent.tsx'
import { FLOW_COLOR_PROPERTY, flowLightOf } from './flow-light.ts'
import { useObserved } from './use-observed.ts'

/**
 * How loud a state is on its card and its tabs (S7): `glow` wants the user's hands, `flow` is running, `lit` is worth a
 * look, `quiet` stays grey.
 */
type StatusLight = 'glow' | 'flow' | 'lit' | 'quiet'

/** A state that has a chip, and how it shows. */
type ShownKind = Exclude<TabStatus['kind'], UnmarkedKind>

const LOOKS: Readonly<Record<ShownKind, { readonly word: CanvasLocaleKey; readonly light: StatusLight }>> = {
  error: { word: 'status.error', light: 'glow' },
  failed: { word: 'status.failed', light: 'glow' },
  approval: { word: 'status.approval', light: 'glow' },
  replied: { word: 'status.replied', light: 'lit' },
  running: { word: 'status.running', light: 'flow' },
  creating: { word: 'status.creating', light: 'flow' },
  'cannot-open': { word: 'status.cannotOpen', light: 'quiet' },
  offline: { word: 'status.offline', light: 'quiet' },
  archived: { word: 'status.archived', light: 'quiet' },
}

/** The owner is archived. Its children only inherit the restriction on sending. */
function hasStatusLabel(status: TabStatus | undefined): status is Extract<TabStatus, { kind: ShownKind }> {
  return !!status && isMarkedKind(status.kind) && !(status.kind === 'archived' && 'ownerTitle' in status)
}

/**
 * A tab's state in words, as its chip writes it: on a multi-tab card the words go in 「⌄ n」's list and the marks' tips
 * (S7 四).
 * @param status - the tab's state.
 * @param t - the canvas's copy.
 * @returns the words; undefined while it has none to show.
 */
export function statusWordOf(status: TabStatus | undefined, t: CardContext['t']): string | undefined {
  if (!hasStatusLabel(status)) return undefined
  return t(LOOKS[status.kind].word)
}

/** The parts of a round the line of light can start from. */
const FLOW_STARTS = 1000
/** Content still loading shows its skeleton only once it has taken this long (S7, 主人 12-17: 快的一闪都不出). */
const LOADING_SKELETON_AFTER_MS = 300
const SECOND_MS = 1000
const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60

/**
 * A tab's state.
 * @param stage - the canvas stage.
 * @param componentId - the tab.
 * @returns its state.
 */
export function useTabStatus(stage: StageController, componentId: ComponentId): TabStatus | undefined {
  const source = useMemo(() => stage.model.statuses.tabStatusOf(componentId), [stage, componentId])
  return useObserved(source)
}

/**
 * A card's state: its most urgent tab's.
 * @param stage - the canvas stage.
 * @param cardId - the card.
 * @returns its state.
 */
export function useCardStatus(stage: StageController, cardId: CardId): CardStatus | undefined {
  const source = useMemo(() => stage.model.statuses.statusOf(cardId), [stage, cardId])
  return useObserved(source)
}

/**
 * What the card frame says of its state, for its stylesheet: the state, and the light it puts on the frame.
 * @param status - the card's state.
 * @returns the frame's data attributes.
 */
export function frameStatusAttributes(status: CardStatus | undefined): Record<string, string | undefined> {
  const kind = status?.status.kind
  if (kind === undefined || !isMarkedKind(kind)) return {}
  return { 'data-oa-status': kind, 'data-oa-status-light': LOOKS[kind].light }
}

/**
 * Where in its round a card's line of light starts, by the card: lines side by side do not go round together.
 * @param cardId - the card.
 * @returns the share of the round, 0 to 1.
 */
function flowStartOf(cardId: CardId): number {
  let hash = 0
  for (const character of cardId) hash = (hash * 31 + character.charCodeAt(0)) % FLOW_STARTS
  return hash / FLOW_STARTS
}

/**
 * The line of light on a card's edge, as the stylesheet draws it: `focused` in the canvas's color, `waiting` for the user
 * and `running` in the state's, `still` in the state's at the top of the card.
 */
type FlowLineKind = 'focused' | 'waiting' | 'running' | 'still'

/** The line each state draws; a state here goes before the focus, which the shown tab says too. */
const STATUS_LINES: Readonly<Record<ShownKind, FlowLineKind | undefined>> = {
  error: 'still',
  failed: 'still',
  approval: 'waiting',
  replied: 'still',
  running: 'running',
  creating: 'running',
  offline: undefined,
  archived: undefined,
  'cannot-open': undefined,
}

function flowLineOf(status: CardStatus | undefined, isFocused: boolean): FlowLineKind | undefined {
  const kind = status?.status.kind
  const statusLine = kind !== undefined && isMarkedKind(kind) ? STATUS_LINES[kind] : undefined
  if (statusLine !== undefined) return statusLine
  return isFocused ? 'focused' : undefined
}

/**
 * The line of light on the edge of the focused card and of a card with a state to show (owner 12-21). It goes round only
 * while it can be seen: with the window out of front or the card out of the viewport it stops where it is, so an idle
 * window draws nothing; with reduced motion the stylesheet keeps it still.
 * @param props - the card, its state, whether it is focused, and the stage.
 * @returns the line, or nothing for a card with neither.
 */
export function StatusFlow({ cardId, status, isFocused, stage }: {
  readonly cardId: CardId
  readonly status: CardStatus | undefined
  readonly isFocused: boolean
  readonly stage: StageController
}) {
  const isWindowInFront = useObserved(stage.foreground)
  const isInView = useObserved(stage.model.view.visible, visible => visible.has(cardId))
  const line = flowLineOf(status, isFocused)
  if (line === undefined) return null
  return <FlowLine line={line} isPaused={!isWindowInFront || !isInView} start={flowStartOf(cardId)} />
}

/** The parts of the ring the light shows through; the top and the bottom have the corners. */
const RING_PARTS = ['top', 'right', 'bottom', 'left'] as const

/**
 * The line itself: one picture of the light, turning behind each part of the ring. Each part is narrow, so nothing
 * here is painted or masked at the card's size (flow-light.ts).
 * @param props - how the line is drawn, whether it stands where it is, and the share of the round it starts at.
 * @returns the line.
 */
function FlowLine({ line, isPaused, start }: { readonly line: FlowLineKind; readonly isPaused: boolean; readonly start: number }) {
  const ring = useRef<HTMLSpanElement>(null)
  const [light, setLight] = useState<string>()
  useLayoutEffect(() => {
    const element = ring.current
    /* v8 ignore next -- the effect runs after the line mounted */
    if (element === null) return undefined
    const draw = (): void => { setLight(flowLightOf(element)) }
    draw()
    // The color comes from the theme, the canvas and the card's state, all through the stylesheet, which says when it
    // has changed by ending the property's transition.
    const onTransitionEnd = (event: TransitionEvent): void => {
      if (event.propertyName === FLOW_COLOR_PROPERTY) draw()
    }
    element.addEventListener('transitionend', onTransitionEnd)
    return () => { element.removeEventListener('transitionend', onTransitionEnd) }
  }, [])
  return <span
    ref={ring}
    className={css.statusFlow}
    data-oa-status-flow={line}
    data-oa-flow-paused={isPaused ? '' : undefined}
    style={{ '--oa-flow-start': start } as CSSProperties}
  >
    {light !== undefined && RING_PARTS.map(part => <span key={part} className={css.flowPart} data-part={part}>
      <img className={css.flowLight} src={light} alt='' draggable={false} />
    </span>)}
  </span>
}

/**
 * How long something has run, as the chip writes it: minutes and seconds, hours first from an hour on.
 * @param elapsedMs - how long.
 * @returns the time, such as 「1:05」.
 */
export function elapsedText(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / SECOND_MS))
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
  const hours = Math.floor(minutes / MINUTES_PER_HOUR)
  const twoDigits = (value: number): string => String(value).padStart(2, '0')
  const secondsPart = twoDigits(seconds % SECONDS_PER_MINUTE)
  if (hours === 0) return `${String(minutes)}:${secondsPart}`
  return `${String(hours)}:${twoDigits(minutes % MINUTES_PER_HOUR)}:${secondsPart}`
}

/** The time since a run began, counting each second while it shows. */
function Elapsed({ since }: { readonly since: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()) }, SECOND_MS)
    return () => { window.clearInterval(timer) }
  }, [])
  return <span className={css.statusTime} data-oa-status-time=''>{elapsedText(now - since)}</span>
}

/** The lead of a chip or a mark: a ring turning for a running state, a dot for the others, nothing for a quiet one. */
function StatusLead({ kind }: { readonly kind: ShownKind }) {
  const light = LOOKS[kind].light
  if (light === 'flow') return <span className={css.statusRing} />
  if (light === 'quiet') return null
  return <span className={css.statusDot} />
}

/**
 * The chip on the selected tab (S7: 带字的小胶囊). By the card's width it shows its words and time, its words, or
 * its dot alone (the words in its tip); other tabs carry marks.
 * @param props - the tab's state and the canvas's copy.
 * @returns the chip, or nothing while the tab has no state to show.
 */
export function StatusChip({ status, t }: { readonly status: TabStatus | undefined; readonly t: CardContext['t'] }) {
  if (!hasStatusLabel(status)) return null
  const look = LOOKS[status.kind]
  const word = t(look.word)
  return <span className={css.statusChip} data-oa-status-chip={status.kind} data-light={look.light} title={word}>
    <StatusLead kind={status.kind} />
    <span className={css.statusWord}>{word}</span>
    {status.kind === 'running' && <Elapsed since={status.since} />}
  </span>
}

/**
 * A state without words: a ring for a running one, a dot for one waiting on the user, replied or in error; none for a
 * quiet one. It marks a tab not shown and a card seen from far away.
 * @param props - the state, the canvas's copy, and whether it lies on an icon's corner as a dot, taking no room.
 * @returns the mark, or nothing.
 */
export function StatusMark({ status, t, isAtIcon = false }: {
  readonly status: TabStatus | undefined
  readonly t: CardContext['t']
  readonly isAtIcon?: boolean
}) {
  if (status === undefined || !isMarkedKind(status.kind)) return null
  const look = LOOKS[status.kind]
  if (look.light === 'quiet') return null
  return <span
    className={css.tabMark}
    data-oa-tab-mark={status.kind}
    data-oa-at-icon={isAtIcon ? '' : undefined}
    data-light={look.light}
    title={t(look.word)}
  >
    <StatusLead kind={status.kind} />
  </span>
}

/**
 * A tab's state on a card of several: the shown tab's chip, and another's mark where its × is until the pointer is on the
 * tab (S7 四), at the icon's corner on a tab shown as its icon alone.
 * @param props - the tab, whether the card shows it, whether the mark lies on its icon's corner, and the card context.
 * @returns the chip or the mark, or nothing.
 */
export function TabStatusMark({ componentId, context, selected, isAtIcon = false }: {
  readonly componentId: ComponentId
  readonly context: CardContext
  readonly selected: boolean
  readonly isAtIcon?: boolean
}) {
  const status = useTabStatus(context.stage, componentId)
  if (selected) return <StatusChip status={status} t={context.t} />
  return <StatusMark status={status} t={context.t} isAtIcon={isAtIcon} />
}

/**
 * The dot on 「⌄ n」: the most urgent state of the tabs out of sight (S7 四); none when they have none.
 * @param props - the tabs out of sight and the card context.
 * @returns the dot, or nothing.
 */
export function HiddenTabsMark({ componentIds, context }: {
  readonly componentIds: readonly ComponentId[]
  readonly context: CardContext
}) {
  const statuses = useObserved(context.stage.model.statuses.tabs)
  const urgent = mostUrgent(componentIds.flatMap((componentId) => {
    const status = statuses.get(componentId)
    return status === undefined ? [] : [{ status }]
  }))
  const kind = urgent?.status.kind
  if (kind === undefined || !isMarkedKind(kind) || LOOKS[kind].light === 'quiet') return null
  return <span className={css.hiddenTabsMark} data-oa-hidden-mark={kind} data-light={LOOKS[kind].light} />
}

/** Marks the one control a read-only tab's content keeps: trying to reach its host again. */
const RECONNECT_ELEMENT = '[data-oa-reconnect]'

/** Elements that send, approve or change the content: what an offline or archived tab may not do (S16 三: 能滚、能复制). */
const ACTING_ELEMENTS = 'button, [role="button"], a[href], input[type="submit"], input[type="checkbox"], input[type="radio"], select'

/**
 * Keep a read-only tab's content from acting (S16 三, 负责人 12-18: 宿主在正文外面挡): clicks on its controls and ↩ in its
 * fields are taken before the content sees them; scrolling and selecting words to copy go on.
 * @returns the capture handlers for the content's wrapper.
 */
export function readOnlyGuards() {
  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const isActing = event.target instanceof Element
      && event.target.closest(ACTING_ELEMENTS) !== null && event.target.closest(RECONNECT_ELEMENT) === null
    if (!isActing) return
    event.preventDefault()
    event.stopPropagation()
  }
  const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const isReconnecting = event.target instanceof Element && event.target.closest(RECONNECT_ELEMENT) !== null
    if (event.key !== 'Enter' || isReconnecting) return
    event.preventDefault()
    event.stopPropagation()
  }
  return { onClickCapture, onKeyDownCapture }
}


/**
 * The strip at the foot of a read-only tab, standing in for its input.
 * @param props - the tab, its state and the card context.
 * @returns the strip.
 */
export function ReadOnlyStrip({ componentId, status, context }: {
  readonly componentId: ComponentId
  readonly status: ReadOnlyStatus
  readonly context: CardContext
}) {
  if (status.kind === 'offline') return <OfflineStrip componentId={componentId} connection={status.connection} context={context} />
  return <ArchivedStrip status={status} context={context} />
}

/** The strip at an offline tab's foot: reconnecting by itself for two minutes, then a retry (S16 三、四). */
function OfflineStrip({ componentId, connection, context }: {
  readonly componentId: ComponentId
  readonly connection: 'reconnecting' | 'failed'
  readonly context: CardContext
}) {
  const { stage, t } = context
  const isFailed = connection === 'failed'
  return <div className={css.statusStrip} data-oa-status-strip='offline' role='status'>
    <Icon name='oi/database/disconnect' size={14} />
    <span className={css.statusStripText}>{isFailed ? t('status.unreachable') : t('status.reconnecting')}</span>
    {isFailed && <button type='button' className={css.statusStripAction} onClick={() => { stage.model.statuses.reconnect(componentId) }}>
      {t('status.retry')}
    </button>}
  </div>
}

/** The strip at an archived tab's foot, with its way back (S7: 已归档，只能看 · 取消归档). */
function ArchivedStrip({ status, context }: { readonly status: Extract<ReadOnlyStatus, { kind: 'archived' }>; readonly context: CardContext }) {
  const { t } = context
  const [hasFailed, setFailed] = useState(false)
  const onRestore = (): void => {
    if (!('restore' in status)) return
    setFailed(false)
    status.restore().catch((error: unknown) => {
      console.error('canvas: unarchiving failed', error)
      setFailed(true)
    })
  }
  let label = hasFailed ? t('archived.restoreFailed') : t('archived.label')
  if ('ownerTitle' in status) {
    label = status.ownerTitle ? t('archived.owner', { name: status.ownerTitle }) : t('archived.ancestor')
  }
  return <div className={`${css.statusStrip} ${css.archivedStrip}`} data-oa-status-strip='archived' role='status'>
    <Icon name='oi/general/archive' size={14} />
    <span className={css.statusStripText}>{label}</span>
    {'restore' in status && <button type='button' className={css.statusStripAction} onClick={onRestore}>{t('archived.restore')}</button>}
  </div>
}

/** The plate's small badge, by why the tab cannot open (S7 三). */
const CANNOT_OPEN_BADGES: Readonly<Record<CannotOpen['kind'], IconName>> = {
  'no-plugin': 'nodes/plugin',
  'needs-plugin': 'nodes/plugin',
  'broken-state': 'status/warning',
  missing: 'general/search',
  'not-supported-yet': 'general/hide',
}

/** What the plate says, its two lines. */
function cannotOpenWords(why: CannotOpen, kindName: string, t: CardContext['t']): { readonly title: string; readonly reason: string } {
  switch (why.kind) {
    case 'no-plugin': return { title: t('unavailable.noPlugin', { plugin: why.plugin }), reason: t('unavailable.noPluginWhy') }
    case 'needs-plugin': return { title: t('unavailable.noPlugin', { plugin: why.label() }), reason: t('unavailable.noPluginWhy') }
    case 'broken-state': return { title: t('unavailable.broken'), reason: t('unavailable.brokenWhy', { kind: kindName }) }
    case 'missing': return { title: t('unavailable.missing', { kind: kindName }), reason: t('unavailable.missingWhy') }
    case 'not-supported-yet': return { title: t('unavailable.unsupported'), reason: why.label() }
  }
}

/** A way out on a plate: the first one given is drawn as the primary. */
interface PlateAction {
  readonly label: string
  readonly run: () => void
}

/**
 * The plate standing in for a tab's content (S7 三): the kind's drawing with a badge saying what happened, two lines,
 * and its ways out, the first the primary one.
 * @param props - what the plate says and offers.
 * @returns the plate.
 */
function StatusPlate({ glyph, badge, isDanger, title, reason, actions, marker }: {
  readonly glyph: IconName
  readonly badge: IconName
  readonly isDanger: boolean
  readonly title: string
  readonly reason: string
  readonly actions: readonly PlateAction[]
  readonly marker: Record<string, string>
}) {
  return <div className={css.cannotOpen} role='status' {...marker}>
    <span className={css.cannotOpenPlate}>
      <Icon name={glyph} size={24} />
      <span className={css.cannotOpenBadge} data-danger={isDanger ? '' : undefined}><Icon name={badge} size={12} /></span>
    </span>
    <strong className={css.cannotOpenTitle}>{title}</strong>
    <span className={css.cannotOpenReason}>{reason}</span>
    <span className={css.cannotOpenActions}>
      {actions.map((action, index) => <button
        key={action.label}
        type='button'
        className={index === 0 && actions.length > 1 ? css.cannotOpenPrimary : css.cannotOpenButton}
        onClick={action.run}
      >{action.label}</button>)}
    </span>
  </div>
}

/**
 * A tab that cannot open (K7, S7 三): it stays where it was; its plate (the kind's drawing with a badge saying why),
 * two lines, the kind's own way out if it gives one, and closing it — the tab, or the card when it is the only tab.
 * @param props - the tab, why, its kind as stored, whether it is its card's only tab, and the card context.
 * @returns the plate.
 */
export function CannotOpenContent({ componentId, why, storedKind, isOnlyTab, context }: {
  readonly componentId: ComponentId
  readonly why: CannotOpen
  readonly storedKind: string
  readonly isOnlyTab: boolean
  readonly context: CardContext
}) {
  const { stage, t } = context
  useObserved(stage.registry.revision)
  const look = stage.model.kindOf(storedKind)
  const words = cannotOpenWords(why, look?.label() ?? storedKind, t)
  const recover = why.kind === 'missing' || why.kind === 'needs-plugin' || why.kind === 'not-supported-yet' ? why.recover : undefined
  const close: PlateAction = {
    label: isOnlyTab ? t('unavailable.closeCard') : t('unavailable.closeTab'),
    run: () => { stage.closeTab(componentId) },
  }
  const actions = recover === undefined ? [close] : [{ label: recover.label(), run: () => { void recover.run() } }, close]
  return <StatusPlate
    glyph={look?.glyph ?? 'status/warning'}
    badge={CANNOT_OPEN_BADGES[why.kind]}
    isDanger={false}
    title={words.title}
    reason={words.reason}
    actions={actions}
    marker={{ 'data-oa-cannot-open': why.kind }}
  />
}

/**
 * A tab whose making failed and whose kind has no starting view to keep (S7 没建成): its plate with a red badge, why,
 * a retry and closing it. It does not go away by itself.
 * @param props - the tab being made, its kind, whether it is its card's only tab, and the card context.
 * @returns the plate.
 */
export function FailedStartContent({ placeholderId, kind, isOnlyTab, context }: {
  readonly placeholderId: ComponentId
  readonly kind: string
  readonly isOnlyTab: boolean
  readonly context: CardContext
}) {
  const { stage, t } = context
  useObserved(stage.registry.revision)
  const look = stage.model.kindOf(kind)
  const close: PlateAction = {
    label: isOnlyTab ? t('unavailable.closeCard') : t('unavailable.closeTab'),
    run: () => { stage.closeTab(placeholderId) },
  }
  const retry: PlateAction = { label: t('start.retry'), run: () => { stage.retryStart(placeholderId) } }
  return <StatusPlate
    glyph={look?.glyph ?? 'status/warning'}
    badge='status/error'
    isDanger
    title={t('status.failed')}
    reason={t('start.failedWhy')}
    actions={[retry, close]}
    marker={{ 'data-oa-start-failed': '' }}
  />
}

/** Rows of the skeleton, in percent of the width; a tall one stands for a message (S7 骨架). */
const SKELETON_ROWS: readonly (number | 'tall')[] = [62, 88, 'tall', 74, 46]

/**
 * Grey bars standing in for content (S7): `loading`, content still loading, only once it has taken more than 0.3 s and
 * breathing slowly; `creating`, a tab being made, at once, the running tone sweeping over it. Still with reduced motion.
 * @param props - which of the two.
 * @returns the skeleton once it is due.
 */
export function StatusSkeleton({ tone }: { readonly tone: 'loading' | 'creating' }) {
  const isWaited = tone === 'loading'
  const [isDue, setDue] = useState(!isWaited)
  useEffect(() => {
    if (!isWaited) return undefined
    const timer = window.setTimeout(() => { setDue(true) }, LOADING_SKELETON_AFTER_MS)
    return () => { window.clearTimeout(timer) }
  }, [isWaited])
  if (!isDue) return null
  return <div className={css.skeleton} data-oa-skeleton={tone} aria-hidden='true'>
    {SKELETON_ROWS.map((row, index) => row === 'tall'
      ? <i key={index} className={css.skeletonTall} />
      : <i key={index} style={{ width: `${String(row)}%` }} />)}
  </div>
}
