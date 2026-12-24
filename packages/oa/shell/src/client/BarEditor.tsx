/**
 * The bar editor (S11 1.4): a picture of the window whose bars take icons, over every icon there is. An icon is dragged,
 * or picked and then put where the user clicks; the ones on a bar stay listed with a check. What does not fit on a bar
 * is in its 「⋯」 here exactly when it is on the window's own bar.
 * @module
 */
import {
  useCallback, useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode,
} from 'react'
import { Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { V1_METRICS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar, projectColorVar } from '@openatelier/ui-brand/client/palette'
import {
  BAR_BUTTON_IDS, type BarEdge, type BarEditorParts, type BarEditorProps, type BarEditorSource, type BarEditorView, type BarSegment,
} from '../contract.ts'
import {
  BarEditorModel, cellToward, groupIds, type BarPlace, type Direction, type EditorGesture, type FocusCell,
} from './bar-editor-model.ts'
import { buttonName, UNDESCRIBED_ICON, type BarButtonDescriptions, type BarButtonGroup, type BarButtons } from './bar-buttons.ts'
import { barGridVariables } from './bar-grid.ts'
import { BAR_EDGES, BAR_SEGMENTS, placedLayout, spotOf, type RegisteredBarButtons } from './bar-layout.ts'
import { isCrossBar, type BarMeasures, type WindowSize } from './bar-measures.ts'
import { OVERFLOW_COUNT_FROM } from './bar-overflow.ts'
import { previewHit } from './bar-preview-geometry.ts'
import { useBarDrag } from './use-bar-drag.ts'
import { BarEditorPicture } from './BarEditorPicture.tsx'
import bars from './Bars.module.css'
import css from './BarEditor.module.css'

/** What the shell gives the editor besides what the page does. */
export type BarEditorInjected = {
  readonly registered: HostObservable<RegisteredBarButtons>
  readonly measures: BarMeasures
  readonly hooks: {
    readonly barButtons: HostObservable<RegisteredBarButtons>
    readonly barButtonDescriptions: HostObservable<BarButtonDescriptions>
    /** The keys of each command, for the icons' tips. */
    readonly buttonKeys: HostObservable<ReadonlyMap<string, readonly string[]>>
  }
}

type Copy = PropsLocale<'oaShell'>['t']

/** With more plugins of the user's than this, they are counted and can be searched. */
const FEW_PLUGINS = 12
/** How much smaller than the window its picture draws the bars. */
const PICTURE_SCALE = 6 / 7
/** A bar button's icon, on that scale. */
const PICTURE_ICON_PX = Math.round(16 * PICTURE_SCALE)
const CELLS = '[data-button], [data-target]'
const DIRECTIONS: ReadonlySet<string> = new Set<Direction>(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

function isDirection(key: string): key is Direction {
  return DIRECTIONS.has(key)
}

function cellOf(element: HTMLElement): FocusCell {
  const place = element.closest<HTMLElement>('[data-segment]')
  const id = element.dataset.button
  if (id !== undefined) return { type: place === null ? 'tray' : 'placed', id }
  return { type: 'place', edge: place?.dataset.edge as BarEdge, segment: place?.dataset.segment as BarSegment }
}

function onEditorKey(event: KeyboardEvent<HTMLDivElement>, model: BarEditorModel): void {
  const hasModifier = event.altKey || event.ctrlKey || event.metaKey
  const target = event.target
  if (hasModifier || !(target instanceof HTMLElement) || !target.matches(CELLS)) return
  const cell = cellOf(target)
  const removes = event.key === 'Delete' || event.key === 'Backspace'
  if (removes && cell.type !== 'place') {
    event.preventDefault()
    model.remove(cell.id)
  }
  if (!isDirection(event.key)) return
  event.preventDefault()
  const elements = [...event.currentTarget.querySelectorAll<HTMLElement>(CELLS)]
  const boxes = elements.map((element) => {
    const box = element.getBoundingClientRect()
    return { element, cell: cellOf(element), x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  const next = cellToward(cell, event.key, boxes)
  boxes.find(box => box === next)?.element.focus()
}

function useEscape(model: BarEditorModel, isActive: boolean): void {
  useEffect(() => {
    if (!isActive) return
    // Before the page's own Esc: the first press only puts the icon back.
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      model.cancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true) }
  }, [model, isActive])
}

function useWindowSize(): WindowSize {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight })
  const [size, setSize] = useState(read)
  useEffect(() => {
    const onResize = (): void => { setSize(read()) }
    window.addEventListener('resize', onResize)
    return () => { window.removeEventListener('resize', onResize) }
  }, [])
  return size
}

/** Where the window's top row starts (Bars.module.css): after the window buttons, further left in full screen. */
function topRowStart(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--oa-top-row-start')) || 0
}

function useSource(source: BarEditorSource): BarEditorView {
  const [view, setView] = useState(() => source.getSnapshot())
  useEffect(() => {
    const follow = (): void => { setView(source.getSnapshot()) }
    follow()
    return source.subscribe(follow)
  }, [source])
  return view
}

/** Everything the parts of the editor draw from. */
interface EditorFace {
  readonly model: BarEditorModel
  readonly view: BarEditorView
  readonly gesture: EditorGesture
  readonly buttons: BarButtons
  readonly keysOf: (id: string) => readonly string[]
  readonly nameOf: (id: string) => string
  readonly t: Copy
}

function Glyph({ id, buttons, size }: { readonly id: string; readonly buttons: BarButtons; readonly size: number }) {
  const info = buttons.descriptions.get(id)
  return <span className={css.glyph} style={info?.color === undefined ? undefined : { color: paletteVar(info.color) }}>
    <Icon name={info?.icon ?? UNDESCRIBED_ICON} size={size} />
  </span>
}

/** An icon on a bar of the picture. */
function PlacedIcon({ id, face }: { readonly id: string; readonly face: EditorFace }) {
  const { model, view, gesture, buttons, keysOf, nameOf } = face
  const isActive = gesture.kind !== 'idle' && gesture.id === id
  const isZoom = id === BAR_BUTTON_IDS.zoom
  const press = (event: MouseEvent) => {
    // With another icon picked, a click on this one puts that one here: it goes on to the place.
    if (gesture.kind === 'picked' && !isActive) return
    event.stopPropagation()
    model.pick(id)
  }
  return <Tooltip label={nameOf(id)} shortcutKeys={keysOf(id)} side="top" portal disabled={gesture.kind === 'dragging'}>
    <button type="button" className={css.icon} data-button={id} data-zoom={isZoom ? '' : undefined} aria-label={nameOf(id)}
      aria-pressed={isActive && gesture.kind === 'picked'} data-lifted={isActive && gesture.kind === 'dragging' ? '' : undefined} onClick={press}>
      {isZoom ? <>{view.isZoomLocked && <Icon name="zoom-locked" size={10} />}100%</> : <Glyph id={id} buttons={buttons} size={PICTURE_ICON_PX} />}
    </button>
  </Tooltip>
}

/** What a bar has no room for: a menu whose rows pick one of them up. */
function FoldedIcons({ ids, face }: { readonly ids: readonly string[]; readonly face: EditorFace }) {
  const { model, buttons, nameOf, t } = face
  const [isOpen, setOpen] = useState(false)
  const label = t('bar.overflow', { count: ids.length })
  const close = useCallback(() => { setOpen(false) }, [])
  const pickUp = useCallback((id: string) => {
    setOpen(false)
    model.cancel()
    model.pick(id)
  }, [model])
  const anchor = <button type="button" className={css.icon} data-folded="" aria-label={label} aria-haspopup="menu" aria-expanded={isOpen}
    title={label} onClick={() => { setOpen(!isOpen) }}>
    {ids.length < OVERFLOW_COUNT_FROM ? <Icon name="general/moreHorizontal" size={PICTURE_ICON_PX} /> : `+${String(ids.length)}`}
  </button>
  return <span className={css.folded} onClick={(event) => { event.stopPropagation() }}>
    <Menu className={css.foldedAnchor} open={isOpen} anchor={anchor} portal onClose={close}
      items={[
        { type: 'label', id: 'heading', text: label },
        ...ids.map(id => ({ id, label: nameOf(id), icon: <Glyph id={id} buttons={buttons} size={16} /> })),
      ]}
      onSelect={pickUp} />
  </span>
}

/** One of the eight places: an end of a bar. */
function Place({ edge, segment, ids, folded, line, face }: BarPlace & {
  readonly ids: readonly string[]
  readonly folded: readonly string[]
  /** Where the dragged icon would go in, from the start of the place. */
  readonly line: number
  readonly face: EditorFace
}) {
  const { model, gesture, t } = face
  const isActive = gesture.kind !== 'idle'
  const target = gesture.kind === 'dragging' ? gesture.target : undefined
  const isHot = target?.edge === edge && target.segment === segment
  const hasMore = segment === 'end' && folded.length > 0
  const isEmpty = ids.length === 0 && !hasMore
  const name = t(`bar.place.${edge}.${segment}`)
  const put = (event: MouseEvent<HTMLDivElement>) => {
    if (gesture.kind !== 'picked') return
    const editor = event.currentTarget.closest<HTMLElement>('[data-oa-bar-editor]')
    // A press by the keyboard is nowhere in particular: the icon goes last.
    const isAimed = event.detail > 0 && editor !== null
    const hit = isAimed ? previewHit(editor, event.clientX, event.clientY, gesture.id) : undefined
    model.placePicked(hit?.spot ?? { edge, segment, before: undefined })
  }
  const icons: ReactElement[] = ids.map(id => <PlacedIcon key={id} id={id} face={face} />)
  // The zoom keeps the corner, as on the window's bar.
  const moreAt = ids.at(-1) === BAR_BUTTON_IDS.zoom ? ids.length - 1 : ids.length
  if (hasMore) icons.splice(moreAt, 0, <FoldedIcons key="folded" ids={folded} face={face} />)
  const lineStyle = isCrossBar(edge) ? { left: line } : { top: line }
  return <div className={css.place} data-edge={edge} data-segment={segment} data-active={isActive ? '' : undefined} data-hot={isHot ? '' : undefined}
    data-empty={isEmpty ? '' : undefined} style={{ '--bar-editor-icons': icons.length } as CSSProperties} onClick={put}>
    <button type="button" className={css.target} data-target="" aria-label={name} tabIndex={isActive ? 0 : -1}>
      {isEmpty && isActive && name}
    </button>
    {icons.length > 0 && <div className={css.icons}>{icons}</div>}
    {isHot && <span className={css.line} style={lineStyle} />}
  </div>
}

/** An icon in the list under the picture; on a bar, it is faint and checked and can be taken from here as well. */
function ListedIcon({ id, face }: { readonly id: string; readonly face: EditorFace }) {
  const { model, view, gesture, buttons, keysOf, nameOf, t } = face
  const spot = spotOf(view.layout, id)
  const name = nameOf(id)
  const label = spot === undefined ? name : t('editor.placedAt', { name, place: t(`bar.place.${spot.edge}.${spot.segment}`) })
  const isActive = gesture.kind !== 'idle' && gesture.id === id
  return <Tooltip label={label} shortcutKeys={keysOf(id)} side="top" portal disabled={gesture.kind === 'dragging'}>
    <button type="button" className={css.tile} data-button={id} data-placed={spot === undefined ? undefined : ''} aria-label={label}
      aria-pressed={isActive && gesture.kind === 'picked'} data-lifted={isActive && gesture.kind === 'dragging' ? '' : undefined}
      onClick={(event) => {
        event.stopPropagation()
        model.pick(id)
      }}>
      <span className={css.square}>
        <Glyph id={id} buttons={buttons} size={16} />
        {spot !== undefined && <span className={css.check}><Icon name="lucide/check" size={9} /></span>}
      </span>
      <span className={css.name}>{name}</span>
    </button>
  </Tooltip>
}

function EmptyNote({ icon, children }: { readonly icon: 'lucide/puzzle' | 'lucide/search'; readonly children: ReactNode }) {
  return <div className={css.none}><span className={css.noneIcon}><Icon name={icon} size={20} /></span>{children}</div>
}

/** Every icon of one group. */
function IconGroup({ group, parts, openMarket, face }: {
  readonly group: BarButtonGroup
  readonly parts: BarEditorParts
  readonly openMarket: () => void
  readonly face: EditorFace
}) {
  const { view, buttons, nameOf, t } = face
  const [query, setQuery] = useState('')
  const { Heading, Button, SearchField } = parts
  const ids = groupIds(group, buttons, nameOf)
  const isMany = group === 'user' && ids.length > FEW_PLUGINS
  const wanted = isMany ? query.trim().toLowerCase() : ''
  const shown = ids.filter(id => nameOf(id).toLowerCase().includes(wanted))
  const placedCount = ids.filter(id => spotOf(view.layout, id) !== undefined).length
  const note = isMany ? { note: t('editor.count', { count: ids.length, placed: placedCount }) } : {}
  const hasNone = ids.length === 0
  return <section className={css.group} data-group={group} aria-label={t(`editor.${group}`)}>
    <Heading title={t(`editor.${group}`)} {...note}>
      {isMany && <SearchField label={t('editor.find')} value={query} onChange={setQuery} />}
    </Heading>
    {shown.length > 0 && <div className={css.tiles}>{shown.map(id => <ListedIcon key={id} id={id} face={face} />)}</div>}
    {hasNone && <EmptyNote icon="lucide/puzzle">
      {t('editor.noPlugins')}<Button onClick={openMarket}>{t('editor.market')}</Button>
    </EmptyNote>}
    {!hasNone && shown.length === 0 && <EmptyNote icon="lucide/search">{t('editor.notFound', { query: query.trim() })}</EmptyNote>}
  </section>
}

/**
 * @param props - whose bars are edited, the page's parts, the buttons there are and the copy.
 * @returns the picture and the icons under it.
 */
export function BarEditor({
  source, parts, registered: registeredSource, measures, useBarButtons, useBarButtonDescriptions, useButtonKeys, t,
}: BarEditorProps & InjectFace<BarEditorInjected> & PropsLocale<'oaShell'>) {
  const view = useSource(source)
  const registered = useBarButtons(value => value)
  const descriptions = useBarButtonDescriptions(value => value)
  const keys = useButtonKeys(value => value)
  const buttons = useMemo(() => ({ registered, descriptions }), [registered, descriptions])
  const model = useMemo(() => new BarEditorModel(source, registeredSource), [source, registeredSource])
  const [gesture, setGesture] = useState<EditorGesture>(() => model.gesture.getSnapshot())
  useEffect(() => {
    const releaseGesture = model.gesture.subscribe(() => { setGesture(model.gesture.getSnapshot()) })
    const unfollow = model.follow()
    return () => {
      unfollow()
      releaseGesture()
    }
  }, [model])
  useEscape(model, gesture.kind !== 'idle')
  const size = useWindowSize()
  const { indicator, handlers } = useBarDrag(model)
  const layout = useMemo(() => placedLayout(view.layout, registered), [view.layout, registered])
  const folded = measures.foldedIn(layout, size, topRowStart(), buttons)
  const face: EditorFace = {
    model, view, gesture, buttons, t,
    keysOf: (id) => {
      const command = descriptions.get(id)?.command
      return command === undefined ? [] : keys.get(command) ?? []
    },
    nameOf: id => buttonName(id, registered, t),
  }
  const canvasColor = view.color === undefined ? 'var(--dsw-alias-label-tertiary)' : projectColorVar(view.color)
  const kindIcons = [...descriptions.values()].filter(({ cardKind }) => cardKind !== undefined)
    .toSorted((left, right) => (left.cardKind?.order ?? 0) - (right.cardKind?.order ?? 0)).map(({ icon }) => icon)
  const drag = gesture.kind === 'dragging' ? gesture : undefined
  const isLeavingBar = drag !== undefined && drag.target === undefined && spotOf(view.layout, drag.id) !== undefined
  const pictureStyle = { ...barGridVariables(PICTURE_SCALE), '--bar-editor-scale': PICTURE_SCALE, '--bar-editor-canvas': canvasColor } as CSSProperties
  return <div className={`${V1_METRICS_CLASS} ${css.editor}`} data-oa-bar-editor=""
    onKeyDown={(event) => { onEditorKey(event, model) }} {...handlers}>
    <div className={css.picture} data-hidden={view.isHidden ? '' : undefined} style={pictureStyle}>
      <BarEditorPicture name={view.name} color={view.color} kinds={kindIcons} t={t} />
      {BAR_EDGES.map(edge => <div key={edge} className={`${css.edge} ${edge === 'top' ? bars.topRow : `${bars.bar} ${bars[edge]}`}`} data-bar={edge}>
        {BAR_SEGMENTS.map(segment => <Place key={segment} edge={edge} segment={segment} line={indicator.line} face={face}
          folded={folded[edge]} ids={layout[edge][segment].filter(id => !folded[edge].includes(id))} />)}
      </div>)}
    </div>
    <div className={css.list} data-active={isLeavingBar ? '' : undefined} onClick={() => { model.removePicked() }}>
      <IconGroup group="system" parts={parts} openMarket={source.openMarket} face={face} />
      <IconGroup group="user" parts={parts} openMarket={source.openMarket} face={face} />
    </div>
    {drag !== undefined && <span className={css.ghost} style={{ left: indicator.x, top: indicator.y }}>
      <Glyph id={drag.id} buttons={buttons} size={16} />
    </span>}
  </div>
}
