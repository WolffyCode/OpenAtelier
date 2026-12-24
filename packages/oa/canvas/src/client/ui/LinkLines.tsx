/**
 * The linkage lines (S9 三, L2): one line from a tab to each card it opens into, in the colour of the first kind of
 * content going along it. They are not drawn unless asked for: while the pointer is on a card's link button (its lines),
 * on a target card's head (the lines into it) or on a link in a tab (the line its kind goes along), while ⌥ is held
 * (all), while a card's panel is open (all of that card's; its targets outline themselves, LinkCardMark.tsx), and into
 * the focused card when it is a target; never while a card is maximized.
 * A line drawn can be clicked: it glows and flows, with a bar to change its rule or 断开 it. Lines are drawn on the
 * screen from where the cards are drawn, so they keep their width at every zoom and reach cards out of sight. They lie on the
 * canvas under the cards (S9「线的主体在画布那一层」): seen in the gaps between cards and cut under the bars like the
 * cards; where a card covers one, a fainter copy over the cards shows it on the card (主人 12-20), so a line is seen from
 * end to end; what goes with a line (its tip, its bar) stays over the cards.
 * @module
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import { linkLineShape, type LineEnd, type LinkLineShape } from '../../layout/link-lines.ts'
import type { AreaSize, Camera } from '../../layout/world.ts'
import type { CardId } from '../../types.ts'
import type { DrawnCard } from '../canvas-model.ts'
import type { LinkEdge, LinkLineRef, LinkPreview } from '../link-model.ts'
import { clampedIntoArea, screenRectOf } from '../screen-rect.ts'
import type { CardContext } from './CardContent.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/** Where the toolbar of a selected line sits above its middle. */
const BAR_RISE = 40
/** Where a line's tip sits from the pointer. */
const TIP_OFFSET = 14

/** The pointer's own reasons to show lines: the card whose link button or head it is on, and whether ⌥ is down. */
interface PointerAsks {
  readonly buttonCard: string | undefined
  readonly headCard: string | undefined
  readonly isAltDown: boolean
}

const NOTHING_ASKED: PointerAsks = { buttonCard: undefined, headCard: undefined, isAltDown: false }

function lineKey(line: LinkLineRef): string {
  return line.fromComponent + '>' + line.toCard
}

/** What `url(#…)` can name: React's ids carry marks a fragment does not take. */
function fragmentId(reactId: string): string {
  return 'oa-link-covers-' + reactId.replaceAll(/[^\w-]/gu, '')
}

function isSameLine(edge: LinkEdge, line: LinkLineRef | undefined): boolean {
  return edge.fromComponent === line?.fromComponent && edge.toCard === line.toCard
}

/**
 * A card where it is seen, as the card itself is drawn (审查 5.1): a pinned card where it is pinned, kept inside the
 * canvas area as CardFrame keeps it; any other by its drawn place (a one-screen canvas may scale it) through the camera.
 */
function seenEnd(card: DrawnCard, camera: Camera, area: AreaSize): LineEnd {
  const { pinned } = card.record
  if (pinned !== undefined) {
    const screen = clampedIntoArea(pinned, area)
    return { x: screen.x, y: screen.y, w: screen.w, h: screen.h, zoom: 1 }
  }
  return { ...screenRectOf(card.rect, camera), zoom: camera.zoom }
}

/** Follow the pointer and ⌥ for the lines they ask for. */
function usePointerAsks(): PointerAsks {
  const [asks, setAsks] = useState<PointerAsks>(NOTHING_ASKED)
  useEffect(() => {
    const document = globalThis.document
    const cardOf = (element: Element | null): string | undefined =>
      element?.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
    const onOver = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      const buttonCard = cardOf(target?.closest('[data-oa-link-button]') ?? null)
      const headCard = cardOf(target?.closest('[data-oa-card-head]') ?? null)
      setAsks(previous => previous.buttonCard === buttonCard && previous.headCard === headCard
        ? previous
        : { ...previous, buttonCard, headCard })
    }
    const onKey = (event: KeyboardEvent): void => {
      setAsks(previous => previous.isAltDown === event.altKey ? previous : { ...previous, isAltDown: event.altKey })
    }
    const onBlur = (): void => { setAsks(NOTHING_ASKED) }
    document.addEventListener('pointerover', onOver, true)
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('keyup', onKey, true)
    globalThis.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerover', onOver, true)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('keyup', onKey, true)
      globalThis.removeEventListener('blur', onBlur)
    }
  }, [])
  return asks
}

/** A drawn line and what it joins. */
interface DrawnLine {
  readonly edge: LinkEdge
  readonly shape: LinkLineShape
}

/**
 * The lines asked for, on the screen.
 * @param props - the card context.
 * @returns the lines, the outlines of the open panel's targets, a hovered line's tip and a selected line's bar.
 */
export function LinkLines({ context, underCards, overCards }: {
  readonly context: CardContext
  readonly underCards: HTMLElement | null
  readonly overCards: HTMLElement | null
}) {
  const { stage } = context
  const links = stage.model.links
  const edges = useObserved(links.edges)
  const maximized = useObserved(stage.model.maximized)
  const focusedCard = useObserved(stage.model.focused)?.cardId
  const panel = useObserved(links.panel)
  const selected = useObserved(links.selectedLine)
  const pointed = useObserved(links.pointed)
  const preview = useObserved(links.preview)
  const asks = usePointerAsks()
  const panelCard = panel?.cardId
  const shown = maximized === undefined ? edges.filter((edge) => {
    const isAskedByPointer = asks.isAltDown || edge.fromCard === asks.buttonCard || edge.toCard === asks.headCard
    const isOfPanel = preview === undefined && (edge.fromCard === panelCard || edge.toCard === panelCard)
    const isOfPointedLink = preview === undefined && edge.fromComponent === pointed?.from && edge.scenes.includes(pointed.scene)
    return isAskedByPointer || isOfPanel || isOfPointedLink || edge.toCard === focusedCard || isSameLine(edge, selected)
  }) : []
  // The first times lines come into sight without ⌥, the hint teaches ⌥ (卡片实现规格 20 首次提示).
  const wasShown = useRef(false)
  const isShown = shown.length > 0
  useEffect(() => {
    if (isShown && !wasShown.current && !asks.isAltDown) links.noteLinesShown()
    wasShown.current = isShown
  }, [isShown, asks.isAltDown, links])
  const drawnEdges = [...shown, ...preview === undefined ? [] : previewEdgesOf(preview, shown)]
  if (drawnEdges.length === 0 || underCards === null || overCards === null) return null
  return <LineLayer context={context} underCards={underCards} overCards={overCards} edges={edges} shown={drawnEdges} selected={selected} />
}

/** The lines to the cards an open the pointer is on could go to, which no rule of the tab may lead to. */
function previewEdgesOf(preview: LinkPreview, shown: readonly LinkEdge[]): LinkEdge[] {
  const { item, fromComponent, fromCard } = preview
  const isDrawn = (toCard: CardId): boolean => shown.some(edge => isSameLine(edge, { fromComponent, toCard }))
  return preview.cards
    .filter(toCard => toCard !== fromCard && !isDrawn(toCard))
    .map(toCard => ({ fromComponent, fromCard, toCard, scenes: [item.scene], items: [item] }))
}

/** A line as it is seen: its dashes, the dot it leaves from and the arrow it ends in. */
function LineStroke({ shape }: { readonly shape: LinkLineShape }) {
  return <>
    <path className={css.linePath} d={shape.path} />
    <circle className={css.lineEnd} cx={shape.start.x} cy={shape.start.y} r={3} />
    <polygon className={css.lineEnd} points={shape.arrow} />
  </>
}

/** The lines and what goes with them; it follows the camera only while there are lines. */
function LineLayer({ context, underCards, overCards, edges, shown, selected }: {
  readonly context: CardContext
  readonly underCards: HTMLElement
  readonly overCards: HTMLElement
  readonly edges: readonly LinkEdge[]
  readonly shown: readonly LinkEdge[]
  readonly selected: LinkLineRef | undefined
}) {
  const { stage, t } = context
  const links = stage.model.links
  const camera = useObserved(stage.camera.camera)
  const area = useObserved(stage.camera.area)
  // Where the cards are drawn now, a card a gesture holds where the gesture has it: the lines go along with a card being
  // dragged or resized, and only this layer draws again (主人 12-19).
  const drawn = useObserved(stage.drawnNow)
  const detached = useObserved(stage.detachedTab)
  const [hovered, setHovered] = useState<{ readonly key: string; readonly x: number; readonly y: number } | undefined>(undefined)
  const root = useRef<SVGSVGElement>(null)
  const coversId = fragmentId(useId())
  const rectOf = (cardId: CardId): LineEnd | undefined => {
    const card = drawn.find(candidate => candidate.record.id === cardId)
    return card === undefined ? undefined : seenEnd(card, camera, area)
  }
  const detachedEnd: LineEnd | undefined = detached === undefined
    ? undefined
    : { ...screenRectOf(detached.rect, camera), zoom: camera.zoom }
  // A tab dragged out of its card starts its lines from the card it is drawn as.
  const startOf = (edge: LinkEdge): LineEnd | undefined => detached?.tabId === edge.fromComponent
    ? detachedEnd
    : rectOf(edge.fromCard)
  // What the copy over the cards is cut to: every card where it is seen, and a tab being dragged out as its own card.
  const covers: { readonly key: string; readonly end: LineEnd }[] = drawn.map(card => ({
    key: card.record.id, end: seenEnd(card, camera, area),
  }))
  if (detachedEnd !== undefined) covers.push({ key: 'detached', end: detachedEnd })
  const lines: DrawnLine[] = shown.flatMap((edge) => {
    const from = startOf(edge)
    const to = rectOf(edge.toCard)
    if (from === undefined || to === undefined) return []
    // A line no rule leads along leaves where the card's first one does.
    const slot = Math.max(0, edges.filter(other => other.fromCard === edge.fromCard).indexOf(edge))
    return [{ edge, shape: linkLineShape(from, to, slot) }]
  })
  // A press anywhere but on a line or its bar, or Esc, lets the selected line go.
  useEffect(() => {
    if (selected === undefined) return undefined
    const document = globalThis.document
    const onPress = (event: PointerEvent): void => {
      const isOnLine = event.target instanceof Element && event.target.closest('[data-oa-link-line], [data-oa-link-line-bar]') !== null
      if (!isOnLine) links.selectLine(undefined)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') links.selectLine(undefined)
    }
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [selected, links])
  const nameOf = (edge: LinkEdge) => ({
    from: stage.tabNameOf(edge.fromComponent),
    to: stage.model.cardNameOf(edge.toCard)?.name ?? '',
    classes: edge.items.map(item => item.label()).join(' · '),
  })
  const hoveredLine = lines.find(line => lineKey(line.edge) === hovered?.key)
  const selectedLine = lines.find(line => isSameLine(line.edge, selected))
  return <>
    {createPortal(<svg ref={root} className={css.lines} data-oa-canvas-control='' data-oa-link-lines=''>
      {lines.map(({ edge, shape }) => <g
        key={lineKey(edge)}
        style={{ '--link-color': paletteVar(edge.items[0].color) } as CSSProperties}
        data-oa-link-line={lineKey(edge)}
        data-selected={isSameLine(edge, selected) ? '' : undefined}
      >
        <LineStroke shape={shape} />
        <path
          className={css.lineHit}
          d={shape.path}
          onPointerMove={(event) => {
            const box = root.current?.getBoundingClientRect()
            setHovered({ key: lineKey(edge), x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) })
          }}
          onPointerLeave={() => { setHovered(undefined) }}
          onClick={() => { links.selectLine({ fromComponent: edge.fromComponent, toCard: edge.toCard }) }}
        />
      </g>)}
    </svg>, underCards)}
    {createPortal(<svg className={css.linesOverCards} data-oa-link-lines-over-cards=''>
      <clipPath id={coversId}>
        {covers.map(({ key, end }) => <rect
          key={key}
          className={css.cardCover}
          x={end.x}
          y={end.y}
          width={end.w}
          height={end.h}
          style={{ '--card-zoom': end.zoom } as CSSProperties}
        />)}
      </clipPath>
      <g clipPath={`url(#${coversId})`}>
        {lines.map(({ edge, shape }) => <g
          key={lineKey(edge)}
          style={{ '--link-color': paletteVar(edge.items[0].color) } as CSSProperties}
          data-oa-link-line-over-cards={lineKey(edge)}
          data-selected={isSameLine(edge, selected) ? '' : undefined}
        >
          <LineStroke shape={shape} />
        </g>)}
      </g>
    </svg>, overCards)}
    {hoveredLine !== undefined && hovered !== undefined && selectedLine === undefined && <div
      className={css.lineTip}
      data-oa-link-line-tip=''
      style={{ left: hovered.x + TIP_OFFSET, top: hovered.y + TIP_OFFSET }}
    >
      {t('link.line.title', nameOf(hoveredLine.edge))}
      <small>{nameOf(hoveredLine.edge).classes}</small>
    </div>}
    {selectedLine !== undefined && <div
      className={css.lineBar}
      data-oa-link-line-bar=''
      data-oa-canvas-control=''
      style={{ left: selectedLine.shape.middle.x, top: selectedLine.shape.middle.y - BAR_RISE, '--link-color': paletteVar(selectedLine.edge.items[0].color) } as CSSProperties}
    >
      <span className={css.lineBarItem}>
        <i className={css.dot} />
        {t('link.line.title', nameOf(selectedLine.edge))}
        {' · '}
        {nameOf(selectedLine.edge).classes}
      </span>
      <span className={css.lineBarSeparator} />
      <button
        type='button'
        className={css.lineBarItem}
        data-oa-link-line-rules=''
        onClick={() => {
          const { fromCard, fromComponent } = selectedLine.edge
          links.selectLine(undefined)
          links.showPanel({ cardId: fromCard, componentId: fromComponent })
        }}
      >{t('link.line.rules')}</button>
      <button
        type='button'
        className={`${css.lineBarItem} ${css.lineCut}`}
        data-oa-link-line-cut=''
        onClick={() => { links.disconnectLine(selectedLine.edge).catch(reportFailure) }}
      ><Icon name='general/close' size={12} />{t('link.line.cut')}</button>
    </div>}
  </>
}

function reportFailure(error: unknown): void {
  console.error('canvas: a link change failed', error)
}
