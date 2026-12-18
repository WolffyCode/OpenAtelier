/**
 * What a card shows under its header: the body of its shown tab, a grid tab's icons, a tab being made, or why the
 * tab cannot open. What state a tab is in — cannot open, offline, archived, loading — is the canvas model's
 * (`CardStatusModel`); this only draws it.
 * @module
 */
import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react'
import type { HostObservable, PropsRenderSlots, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarVisibility } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { CannotOpen } from '../../contract.ts'
import type { ComponentRecord } from '../../types.ts'
import type { Placeholder } from '../canvas-model.ts'
import { bodyOccurrence, startingOccurrence, type BodyOccurrence } from '../occurrences.ts'
import type { CanvasLocaleKey } from '../locales.ts'
import type { StageController } from '../stage.ts'
import { componentSignals } from '../view-signals.ts'
import css from './Canvas.module.css'
import { CannotOpenContent, FailedStartContent, ReadOnlyStrip, readOnlyGuards, StatusSkeleton, useTabStatus, type ReadOnlyStatus } from './CardStatus.tsx'
import { useObserved } from './use-observed.ts'

const SCROLL_IDLE_MS = 800

function trackScrolling(content: HTMLDivElement | null) {
  if (content === null) return
  const timers = new Map<HTMLElement, number>()
  const onScroll = (event: Event): void => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    window.clearTimeout(timers.get(target))
    target.dataset.oaScrolling = ''
    const timer = window.setTimeout(() => {
      delete target.dataset.oaScrolling
      timers.delete(target)
    }, SCROLL_IDLE_MS)
    timers.set(target, timer)
  }
  content.addEventListener('scroll', onScroll, true)
  return () => {
    content.removeEventListener('scroll', onScroll, true)
    for (const [target, timer] of timers) {
      window.clearTimeout(timer)
      delete target.dataset.oaScrolling
    }
  }
}

/** The slots a card renders into. */
export type CardSlots = PropsRenderSlots<'canvas.component.body' | 'canvas.component.starting'>

/** What every part of a card gets. */
export interface CardContext extends CardSlots {
  readonly stage: StageController
  readonly t: Translate<CanvasLocaleKey>
  /** The keys of the header's commands as the user has them bound, for its tips. */
  readonly headKeys: HostObservable<HeadKeys>
  /** Whether the shell's bars are hidden and which one peeks out over the cards: a drag reads what covers the canvas again. */
  readonly barVisibility: HostObservable<BarVisibility>
}

/** The keys of 放大 / 还原 and of 关闭卡片 (卡片实现规格 5.2), as their commands are bound; none when unbound. */
export interface HeadKeys {
  readonly maximize: readonly string[]
  readonly close: readonly string[]
}

function Message({ children }: { readonly children: ReactNode }) {
  return <div className={css.message} role='status'>{children}</div>
}

/** The body of a committed component, mounted once per occurrence and given its own context. */
function MountedBody({ record, implementation, context }: {
  readonly record: ComponentRecord
  readonly implementation: string
  readonly context: CardContext
}) {
  const { stage, renderSlot, t } = context
  const [occurrence, setOccurrence] = useState<BodyOccurrence>()
  const componentId = record.id
  useEffect(() => {
    // The occurrence starts in an effect so its signal aborts exactly when this mount ends.
    const signals = componentSignals(componentId, stage.model, stage.camera, stage.foreground)
    const started = bodyOccurrence(record, stage.model, signals)
    setOccurrence(started)
    return () => { started.dispose() }
    // The occurrence follows the record itself; only a new component starts a new one.
  }, [componentId, stage])
  if (occurrence === undefined) return null
  return renderSlot('canvas.component.body', {}, {
    entryKey: implementation,
    hookContext: occurrence.source,
    fallback: <Message>{t('unavailable.noView')}</Message>,
  })
}

/**
 * A committed component: its body, or why it cannot open (K7). Its state comes from the canvas model (K9): an offline
 * or archived tab keeps its body, read only under a strip at its foot; content still loading gets a skeleton over it;
 * a tab whose host the window has not reached yet gets the skeleton alone, its body mounting once the host is there.
 * The tree stays the same through those, so the body is not mounted again and loses nothing.
 * @param props - the component, whether it is its card's only tab, and the card context.
 * @returns the tab content.
 */
export function ComponentContent({ record, isOnlyTab, context }: {
  readonly record: ComponentRecord
  readonly isOnlyTab: boolean
  readonly context: CardContext
}) {
  const { stage } = context
  useObserved(stage.registry.revision)
  const type = stage.registry.effective(record.kind)
  const status = useTabStatus(stage, record.id)
  // The registry and the state are read here too: the model's answer follows them in the same change.
  const isValid = type?.parse(record.state).ok === true
  let cannotOpen: CannotOpen | undefined
  if (status?.kind === 'cannot-open') cannotOpen = status.why
  else if (type === undefined) cannotOpen = { kind: 'no-plugin', plugin: record.kind }
  else if (!isValid) cannotOpen = { kind: 'broken-state' }
  if (cannotOpen !== undefined || type === undefined) {
    return <CannotOpenContent
      componentId={record.id}
      why={cannotOpen ?? { kind: 'no-plugin', plugin: record.kind }}
      storedKind={record.kind}
      isOnlyTab={isOnlyTab}
      context={context}
    />
  }
  // The host not reached yet: nothing is known of the tab, so the body waits (K9 补); a skeleton stands in.
  if (status?.kind === 'connecting') {
    return <div className={css.body} data-oa-card-body='' data-oa-connecting=''><StatusSkeleton tone='loading' /></div>
  }
  const readOnly: ReadOnlyStatus | undefined = status?.kind === 'offline' || status?.kind === 'archived' ? status : undefined
  const guards = readOnly === undefined ? {} : readOnlyGuards()
  return <div className={css.body} data-oa-card-body='' data-oa-read-only={readOnly?.kind}>
    <div ref={trackScrolling} className={css.content} data-stale={readOnly?.kind === 'offline' ? '' : undefined} {...guards}>
      <MountedBody record={record} implementation={type.implementation} context={context} />
    </div>
    {readOnly !== undefined && <ReadOnlyStrip componentId={record.id} status={readOnly} context={context} />}
    {status?.kind === 'loading' && <StatusSkeleton tone='loading' />}
  </div>
}

/**
 * A tab being made: the kind's starting view, or a skeleton (S7 正在创建); once its making failed, the same view under
 * a line that says so with a retry (负责人 12-17: 没建成，请重试 — what was typed into it stays), or, without a starting
 * view, the failed plate (S7 没建成).
 * @param props - the placeholder, whether its making failed, whether it is its card's only tab, and the card context.
 * @returns the tab content.
 */
export function PlaceholderContent({ placeholder, failed, isOnlyTab, context }: {
  readonly placeholder: Placeholder
  readonly failed: boolean
  readonly isOnlyTab: boolean
  readonly context: CardContext
}) {
  const { stage, renderSlot, t } = context
  const startingSource = useMemo(() => startingOccurrence(placeholder, stage.model), [placeholder, stage])
  if (!placeholder.hasStartingView) {
    return <div className={css.body}>
      {failed
        ? <FailedStartContent placeholderId={placeholder.id} kind={placeholder.type.kind} isOnlyTab={isOnlyTab} context={context} />
        : <StatusSkeleton tone='creating' />}
    </div>
  }
  const failure = failed && <div className={css.banner} data-oa-start-failed=''>
    <span>{t('start.failed')}</span>
    <button type='button' className={css.button} onClick={() => { stage.retryStart(placeholder.id) }}>{t('start.retry')}</button>
  </div>
  return <div className={css.body}>
    {failure}
    {renderSlot('canvas.component.starting', {}, { entryKey: placeholder.type.implementation, hookContext: startingSource })}
  </div>
}

/**
 * Mark a scrolling grid while icons lie below what it shows, so its bottom edge fades; it follows scrolling and every
 * change of size (the card resized, plugins coming and going).
 * @param grid - the grid's scrolling element, or null when it unmounts.
 * @returns the cleanup.
 */
function trackMoreBelow(grid: HTMLDivElement | null) {
  if (grid === null) return
  const update = (): void => {
    const isMoreBelow = grid.scrollTop + grid.clientHeight < grid.scrollHeight - 1
    if (isMoreBelow) grid.dataset.more = ''
    else delete grid.dataset.more
  }
  const resizes = new ResizeObserver(update)
  resizes.observe(grid)
  if (grid.firstElementChild !== null) resizes.observe(grid.firstElementChild)
  grid.addEventListener('scroll', update, { passive: true })
  update()
  return () => {
    resizes.disconnect()
    grid.removeEventListener('scroll', update)
  }
}

/** The grid's columns as laid out now, for moving between icons by row and column. */
function columnsOf(tiles: HTMLElement): number {
  const template = getComputedStyle(tiles).gridTemplateColumns
  return Math.max(1, template.split(' ').filter(track => track !== '').length)
}

/** A narrow card's grid has three columns (卡片实现规格 10.2 紧凑格), or fewer when it has fewer icons. */
const COMPACT_COLUMNS = 3

const NEXT_TILE: Readonly<Record<string, (index: number, columns: number) => number>> = {
  ArrowLeft: index => index - 1,
  ArrowRight: index => index + 1,
  ArrowUp: (index, columns) => index - columns,
  ArrowDown: (index, columns) => index + columns,
}

/**
 * A grid tab (卡片实现规格 3.2, 10.2): an icon per kind in force that goes in a grid, by its order; picking one turns
 * the tab into that kind's component where it is. It follows plugins coming and going at once. The first icon takes
 * the keyboard the tab is given, without a ring; the arrow keys move by row and column and show it.
 * @param props - the grid tab and the card context.
 * @returns the grid.
 */
export function GridContent({ record, context }: { readonly record: ComponentRecord; readonly context: CardContext }) {
  const { stage, t } = context
  useObserved(stage.registry.revision)
  const kinds = stage.registry.gridItems()
  const tilesRef = useRef<HTMLDivElement>(null)
  const [isKeyboardUsed, setKeyboardUsed] = useState(false)
  const requestSource = useMemo(() => stage.model.focusRequestOf(record.id), [stage, record.id])
  const request = useObserved(requestSource)
  useLayoutEffect(() => {
    if (request.seq <= request.taken) return
    const first = tilesRef.current?.querySelector('button')
    if (first === null || first === undefined) return
    first.focus({ preventScroll: true })
    stage.model.focusTaken(record.id, request.seq)
  }, [request, stage, record.id, kinds.length])
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const next = NEXT_TILE[event.key]
    const tiles = tilesRef.current
    if (next === undefined || tiles === null) return
    const buttons = [...tiles.querySelectorAll('button')]
    const index = buttons.findIndex(button => button === document.activeElement)
    const target = buttons[next(Math.max(index, 0), columnsOf(tiles))]
    event.preventDefault()
    event.stopPropagation()
    setKeyboardUsed(true)
    target?.focus()
  }
  if (kinds.length === 0) return <Message>{t('grid.empty')}</Message>
  return <div className={css.gridArea}><div ref={trackMoreBelow} className={css.grid} data-oa-grid=''>
    <div
      ref={tilesRef}
      className={css.gridTiles}
      style={{ '--oa-grid-count': kinds.length, '--oa-grid-compact-columns': Math.min(COMPACT_COLUMNS, kinds.length) } as CSSProperties}
      data-keyboard={isKeyboardUsed ? '' : undefined}
      onKeyDown={onKeyDown}
      onPointerDown={() => { setKeyboardUsed(false) }}
    >
      {kinds.map(type => <button
        key={type.kind}
        type='button'
        className={css.gridTile}
        data-kind={type.kind}
        style={{ '--oa-grid-kind': paletteVar(type.color) } as CSSProperties}
        onClick={() => { stage.pickInGrid(record.id, type.kind) }}
      >
        <span className={css.gridGlyph}><Icon name={type.glyph} size={24} /></span>
        <span className={css.gridName}>{type.label()}</span>
      </button>)}
    </div>
  </div></div>
}
