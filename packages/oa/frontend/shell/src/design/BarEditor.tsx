/**
 * The bars of a canvas, edited on a picture of the window over every icon there is. An icon is dragged, or picked and then
 * put where the user clicks. Those on a bar stay listed with a check.
 */
import {
  useEffect, useMemo, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode,
} from 'react'
import { projectColorVar } from '@openatelier/frontend-ui-base'
import { Icon, Menu, SettingsButton, SettingsHeading, SettingsSearch, Tooltip } from '@openatelier/frontend-ui-react'
import { barGridVariables } from '../bar-grid.ts'
import { BAR_BUTTON_IDS as ids, BAR_EDGES, BAR_SEGMENTS, isSide, placeName, spotOf, type BarEdge, type BarSegment } from '../bar-layout.ts'
import { BarEditorModel, cellToward, isDirection, type EditorGesture, type FocusCell } from './bar-editor-model.ts'
import { BarPicture } from './BarPicture.tsx'
import { CanvasSquare } from './CanvasSquare.tsx'
import { listedButtons, type DesignPageModel, type EditedBars } from './page-model.ts'
import { pictureHit } from './picture-hit.ts'
import { useIconDrag } from './use-icon-drag.ts'
import css from './BarEditor.module.css'

/** With more plugins of the user than this, they are counted and can be searched. */
const FEW_PLUGINS = 12
/** How much smaller than the window its picture draws the bars. */
const SCALE = 6 / 7
const ICON_PX = Math.round(16 * SCALE)
/** From this many on, what does not fit is counted. */
const COUNTED_FROM = 2
const CELLS = '[data-button], [data-target]'

function cellOf(element: HTMLElement): FocusCell {
  const place = element.closest<HTMLElement>('[data-segment]')
  const id = element.dataset.button
  if (id !== undefined) return { type: place ? 'placed' : 'tray', id }
  return { type: 'place', edge: place?.dataset.edge as BarEdge, segment: place?.dataset.segment as BarSegment }
}

function onEditorKey(event: KeyboardEvent<HTMLDivElement>, model: BarEditorModel) {
  const { target, key } = event
  const hasModifier = event.altKey || event.ctrlKey || event.metaKey
  if (hasModifier || !(target instanceof HTMLElement) || !target.matches(CELLS)) return
  const cell = cellOf(target)
  const removes = key === 'Delete' || key === 'Backspace'
  if (removes && cell.type !== 'place') {
    event.preventDefault()
    model.remove(cell.id)
  }
  if (!isDirection(key)) return
  event.preventDefault()
  const boxes = [...event.currentTarget.querySelectorAll<HTMLElement>(CELLS)].map((element) => {
    const box = element.getBoundingClientRect()
    return { element, cell: cellOf(element), x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  cellToward(cell, key, boxes)?.element.focus()
}

/** Before the settings hear of Escape: the first press only puts the icon back. */
function useEscape(model: BarEditorModel, isActive: boolean) {
  useEffect(() => {
    if (!isActive) return
    function keydown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      model.cancel()
    }
    window.addEventListener('keydown', keydown, true)
    return () => { window.removeEventListener('keydown', keydown, true) }
  }, [model, isActive])
}

/** Everything the parts of the editor draw from. */
interface Face {
  readonly bars: EditedBars
  readonly model: BarEditorModel
  readonly gesture: EditorGesture
}
const nameOf = (id: string, { bars }: Face) => bars.labels.get(id)![0]

function Glyph({ id, bars, size }: { readonly id: string; readonly bars: EditedBars; readonly size: number }) {
  const [, glyph, color] = bars.labels.get(id)!
  return <span className={css.glyph} style={{ color }}><Icon name={glyph} size={size} /></span>
}

function PlacedFace({ id, edge, bars }: { readonly id: string; readonly edge: BarEdge; readonly bars: EditedBars }) {
  if (id === ids.zoom) return <>{bars.isZoomLocked && <Icon name="zoom-locked" size={10} />}100%</>
  if (id !== ids.canvas || isSide(edge)) return <Glyph id={id} bars={bars} size={ICON_PX} />
  return <>{bars.color ? <CanvasSquare color={bars.color} size="chip" /> : <i className={css.noColor} />}<span>{bars.name}</span></>
}

/** An icon on a bar of the picture. */
function PlacedIcon({ id, edge, face }: { readonly id: string; readonly edge: BarEdge; readonly face: Face }) {
  const { bars, model, gesture } = face
  const isActive = gesture.kind !== 'idle' && gesture.id === id
  const showsName = id === ids.canvas && !isSide(edge)
  function press(event: MouseEvent) {
    // With another icon picked, a click on this one puts that one here: it goes on to the place.
    if (gesture.kind === 'picked' && !isActive) return
    event.stopPropagation()
    model.pick(id)
  }
  return <Tooltip label={nameOf(id, face)} side="top" portal disabled={gesture.kind === 'dragging'}>
    <button type="button" className={css.icon} data-button={id} data-zoom={id === ids.zoom ? '' : undefined} data-canvas={showsName ? '' : undefined}
      aria-label={nameOf(id, face)} aria-pressed={isActive && gesture.kind === 'picked'}
      data-lifted={isActive && gesture.kind === 'dragging' ? '' : undefined} onClick={press}>
      <PlacedFace id={id} edge={edge} bars={bars} />
    </button>
  </Tooltip>
}

/** What a bar has no room for: a menu whose rows pick one of them up. */
function FoldedIcons({ folded, face }: { readonly folded: readonly string[]; readonly face: Face }) {
  const [isOpen, setOpen] = useState(false)
  const label = '放不下的 ' + folded.length + ' 个'
  function pickUp(id: string) {
    setOpen(false)
    face.model.cancel()
    face.model.pick(id)
  }
  const anchor = <button type="button" className={css.icon} data-folded="" aria-label={label} aria-haspopup="menu" aria-expanded={isOpen}
    title={label} onClick={() => { setOpen(!isOpen) }}>
    {folded.length < COUNTED_FROM ? <Icon name="general/moreHorizontal" size={ICON_PX} /> : '+' + folded.length}
  </button>
  return <span className={css.folded} onClick={(event) => { event.stopPropagation() }}>
    <Menu className={css.foldedAnchor} open={isOpen} anchor={anchor} onClose={() => { setOpen(false) }} onSelect={pickUp} items={[
      { type: 'label', id: 'heading', text: label },
      ...folded.map(id => ({ id, label: nameOf(id, face), icon: <Glyph id={id} bars={face.bars} size={16} /> })),
    ]} />
  </span>
}

/** One of the eight places: an end of a bar. */
function Place({ edge, segment, line, face }: {
  readonly edge: BarEdge
  readonly segment: BarSegment
  /** Where the dragged icon would go in, from the start of the place. */
  readonly line: number
  readonly face: Face
}) {
  const { bars, model, gesture } = face
  const known = bars.layout[edge][segment].filter(id => bars.labels.has(id))
  const shown = known.filter(id => !bars.folded[edge].has(id))
  const folded = segment === 'end' ? [...bars.folded[edge]] : []
  const isActive = gesture.kind !== 'idle'
  const target = gesture.kind === 'dragging' ? gesture.target : undefined
  const isHot = target?.edge === edge && target.segment === segment
  const isEmpty = !shown.length && !folded.length
  const name = placeName(edge, segment)
  function put(event: MouseEvent<HTMLDivElement>) {
    if (gesture.kind !== 'picked') return
    const editor = event.currentTarget.closest<HTMLElement>('[data-oa-bar-editor]')!
    // A press by the keyboard is nowhere in particular: the icon goes last.
    const hit = event.detail > 0 ? pictureHit(editor, event.clientX, event.clientY, gesture.id) : undefined
    model.placePicked(hit?.spot ?? { edge, segment })
  }
  const icons: ReactElement[] = shown.map(id => <PlacedIcon key={id} id={id} edge={edge} face={face} />)
  // The zoom keeps the corner, as on the window's bar.
  const moreAt = shown.at(-1) === ids.zoom ? shown.length - 1 : shown.length
  if (folded.length) icons.splice(moreAt, 0, <FoldedIcons key="folded" folded={folded} face={face} />)
  return <div className={css.place} data-edge={edge} data-segment={segment} data-active={isActive ? '' : undefined} data-hot={isHot ? '' : undefined}
    data-empty={isEmpty ? '' : undefined} style={{ '--bar-editor-icons': icons.length } as CSSProperties} onClick={put}>
    <button type="button" className={css.target} data-target="" aria-label={name} tabIndex={isActive ? 0 : -1}>{isEmpty && isActive && name}</button>
    {icons.length > 0 && <div className={css.icons}>{icons}</div>}
    {isHot && <span className={css.line} style={isSide(edge) ? { top: line } : { left: line }} />}
  </div>
}

/** An icon in the list. On a bar it is faint and checked, and can be taken from here as well. */
function ListedIcon({ id, face }: { readonly id: string; readonly face: Face }) {
  const { bars, model, gesture } = face
  const spot = spotOf(bars.layout, id)
  const name = nameOf(id, face)
  const label = spot ? name + '，已放在' + placeName(spot.edge, spot.segment) : name
  const isActive = gesture.kind !== 'idle' && gesture.id === id
  return <Tooltip label={label} side="top" portal disabled={gesture.kind === 'dragging'}>
    <button type="button" className={css.tile} data-button={id} data-placed={spot ? '' : undefined} aria-label={label}
      aria-pressed={isActive && gesture.kind === 'picked'} data-lifted={isActive && gesture.kind === 'dragging' ? '' : undefined}
      onClick={(event) => {
        event.stopPropagation()
        model.pick(id)
      }}>
      <span className={css.square}>
        <Glyph id={id} bars={bars} size={16} />
        {spot && <span className={css.check}><Icon name="lucide/check" size={9} /></span>}
      </span>
      <span className={css.name}>{name}</span>
    </button>
  </Tooltip>
}

function EmptyNote({ icon, children }: { readonly icon: string; readonly children: ReactNode }) {
  return <div className={css.none}><span className={css.noneIcon}><Icon name={icon} size={20} /></span>{children}</div>
}
function Tiles({ buttons, face }: { readonly buttons: readonly string[]; readonly face: Face }) {
  return <div className={css.tiles}>{buttons.map(id => <ListedIcon key={id} id={id} face={face} />)}</div>
}

function UserIcons({ buttons, openMarket, face }: {
  readonly buttons: readonly string[]
  readonly openMarket: () => void
  readonly face: Face
}) {
  const [query, setQuery] = useState('')
  const isMany = buttons.length > FEW_PLUGINS
  const wanted = isMany ? query.trim().toLowerCase() : ''
  const shown = buttons.filter(id => nameOf(id, face).toLowerCase().includes(wanted))
  const placed = buttons.filter(id => spotOf(face.bars.layout, id)).length
  return <section className={css.group} aria-label="用户插件">
    <SettingsHeading level="list" title="用户插件" note={isMany ? buttons.length + ' 个，' + placed + ' 个在栏上' : undefined}>
      {isMany && <SettingsSearch label="找插件" value={query} onChange={setQuery} />}
    </SettingsHeading>
    {shown.length > 0 && <Tiles buttons={shown} face={face} />}
    {!buttons.length && <EmptyNote icon="lucide/puzzle">还没装用户插件<SettingsButton onClick={openMarket}>去插件市场</SettingsButton></EmptyNote>}
    {buttons.length > 0 && !shown.length && <EmptyNote icon="lucide/search">没有叫“{query.trim()}”的插件</EmptyNote>}
  </section>
}

export function BarEditor({ page, bars }: { readonly page: DesignPageModel; readonly bars: EditedBars }) {
  const model = useMemo(() => new BarEditorModel({
    layout: () => page.getView().bars.layout, edit: change => page.editBars(change),
  }), [page])
  const gesture = useSyncExternalStore(model.subscribe, model.getGesture)
  useEffect(() => () => { model.cancel() }, [model, bars.key])
  useEscape(model, gesture.kind !== 'idle')
  const { indicator, handlers } = useIconDrag(model)
  const face: Face = { bars, model, gesture }
  const { system, user } = listedButtons(bars.labels)
  const dragged = gesture.kind === 'dragging' ? gesture : undefined
  const isLeavingBar = !!dragged && !dragged.target && !!spotOf(bars.layout, dragged.id)
  const pictureStyle = {
    ...barGridVariables(SCALE), '--bar-editor-scale': SCALE,
    '--bar-editor-canvas': bars.color ? projectColorVar(bars.color) : 'var(--oa-alias-label-tertiary)',
  } as CSSProperties
  return <div className={css.editor} data-oa-bar-editor="" onKeyDown={(event) => { onEditorKey(event, model) }} {...handlers}>
    <div className={css.picture} data-hidden={bars.isHidden ? '' : undefined} style={pictureStyle}>
      <BarPicture isNew={!bars.color} kinds={bars.kinds} />
      {BAR_EDGES.map(edge => <div key={edge} data-bar={edge} className={css.edge + (edge === 'top' ? ' oa-bar-topRow' : ' oa-bar-bar oa-bar-' + edge)}>
        {BAR_SEGMENTS.map(segment => <Place key={segment} edge={edge} segment={segment} line={indicator.line} face={face} />)}
      </div>)}
    </div>
    <div className={css.list} data-active={isLeavingBar ? '' : undefined} onClick={() => { model.removePicked() }}>
      <section className={css.group} aria-label="官方插件">
        <SettingsHeading level="list" title="官方插件" />
        <Tiles buttons={system} face={face} />
      </section>
      <UserIcons buttons={user} openMarket={() => { page.openMarket() }} face={face} />
    </div>
    {dragged && <span className={css.ghost} style={{ left: indicator.x, top: indicator.y }}>
      <Glyph id={dragged.id} bars={bars} size={16} />
    </span>}
  </div>
}
