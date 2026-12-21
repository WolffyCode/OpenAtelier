/**
 * A card drawn from far away (画布交互规格 2, S6 6, C1): below 30% its summary face, the kind's color as a strip on top,
 * its icon, the card's name and a line under it; below 15% only a block of the kind's color. Either carries the mark of
 * the card's state, which the card's own edge does not show from there: the summary at its icon's corner, so the name
 * keeps its room, the block at its own. The face is drawn in screen pixels whatever the zoom, so its words stay
 * readable, and it stands for the card's head: it is pressed to move the card, clicked to focus it, right-clicked for
 * the card menu; a double click flies back to 100% with the card in the middle.
 * @module
 */
import { useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { DrawnCard } from '../canvas-model.ts'
import type { CardContext } from './CardContent.tsx'
import { StatusMark, useCardStatus } from './CardStatus.tsx'
import { TabDrawing } from './KindGlyph.tsx'
import css from './SummaryFace.module.css'
import { useObserved } from './use-observed.ts'

/** The tiers a card draws as a face in (画布交互规格 2). */
export type FaceTier = 'summary' | 'block'

/** What the face does when it is pressed, clicked, double-clicked or right-clicked: what the card's head does. */
export interface FaceGestures {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  readonly onClick: () => void
  readonly onDoubleClick: () => void
  readonly onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void
}

const NO_TITLE: HostObservable<string | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }
/** Title icon (S6 6 .sf .t .ic). */
const TITLE_ICON_SIZE = 14

/**
 * @param props - the card, the tier, whether it is focused, the card context and what its gestures do.
 * @returns the face, over the whole card.
 */
export function SummaryFace({ card, tier, isFocused, context, gestures }: {
  readonly card: DrawnCard
  readonly tier: FaceTier
  readonly isFocused: boolean
  readonly context: CardContext
  readonly gestures: FaceGestures
}) {
  const { stage } = context
  const face = useRef<HTMLDivElement>(null)
  useObserved(stage.registry.revision)
  const shown = card.tabs.find(tab => tab.kind === 'component' ? tab.record.id === card.selected : tab.placeholder.id === card.selected)
  const kind = shown?.kind === 'component' ? shown.record.kind : shown?.placeholder.type.kind
  const type = kind === undefined ? undefined : stage.registry.effective(kind)
  const file = shown?.kind === 'component' ? type?.iconFileOf(shown.record.state) : undefined
  // The card's name follows its shown tab's title (a Session renamed while the card is far away).
  const shownId = shown?.kind === 'component' ? shown.record.id : undefined
  const titleSource = useMemo(() => (shownId === undefined ? undefined : stage.model.titleOf(shownId)) ?? NO_TITLE, [stage, shownId])
  useObserved(titleSource)
  const name = stage.model.cardNameOf(card.record.id)?.name ?? ''
  const status = useCardStatus(stage, card.record.id)?.status

  // The world scales the card by the zoom; the face undoes it, so it is laid out and drawn in screen pixels.
  useLayoutEffect(() => {
    const element = face.current
    /* v8 ignore next -- the effect runs after the face mounted */
    if (element === null) return undefined
    const { camera } = stage.camera
    let drawnZoom: number | undefined
    const draw = (): void => {
      const { zoom } = camera.getSnapshot()
      if (zoom === drawnZoom) return
      drawnZoom = zoom
      element.style.setProperty('--oa-face-zoom', String(zoom))
    }
    draw()
    return camera.subscribe(draw)
  }, [stage])

  const kindColor = type === undefined ? undefined : paletteVar(type.color)
  return <div
    ref={face}
    className={tier === 'block' ? css.block : css.face}
    data-oa-card-head=''
    data-oa-summary-face={tier}
    data-focused={isFocused ? '' : undefined}
    style={kindColor === undefined ? undefined : { '--oa-face-kind': kindColor } as CSSProperties}
    onPointerDown={gestures.onPointerDown}
    onClick={gestures.onClick}
    onDoubleClick={gestures.onDoubleClick}
    onContextMenu={gestures.onContextMenu}
  >
    {tier === 'summary' && <>
      <div className={css.title}>
        <span className={css.icon} style={{ color: kindColor }}>
          <TabDrawing type={type} file={file} size={TITLE_ICON_SIZE} />
          <StatusMark status={status} t={context.t} isAtIcon />
        </span>
        <span className={css.name} data-oa-summary-name=''>{name}</span>
      </div>
      <div className={css.line} data-oa-summary-line=''>{type?.label() ?? kind}</div>
    </>}
    {tier === 'block' && <span className={css.corner}><StatusMark status={status} t={context.t} /></span>}
  </div>
}
