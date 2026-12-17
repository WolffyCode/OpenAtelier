/** The stage fills the window. The four bars (S11 一) and the overlay owners stay above it. */
import { Fragment, useEffect, useMemo, type CSSProperties, type ReactNode } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { BAR_ATTRIBUTE, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, SHELL_STAGE_SLOT, type BarEdge } from '../contract.ts'
import { DEFAULT_BAR_LAYOUT, hasButtons, placedLayout, type BarLayout, type BarRow } from './bar-layout.ts'
import { ConfirmDialog, ToastBar, type OverlaysProps } from './Overlays.tsx'
import css from './ShellFrame.module.css'

/** The top row's height: it is always there (S11 1.2). */
const TOP_ROW_PX = 40
/** A side bar's width, drawn only with a button on it. */
const SIDE_BAR_PX = 44
/** The bottom bar's height, drawn only with a button on it. */
const BOTTOM_BAR_PX = 36
/** The bar at the bottom centre sits this far above the window's bottom, or above the bottom bar (S11 1.8). */
const TOAST_GAP_PX = 18
/** How far past the top row cards fade in under it (S11 1.3: opaque to 40, gone by 76). */
const TOP_FADE_PX = 36
/** How far past a side or bottom bar cards fade in under it. */
const EDGE_FADE_PX = 32

type TitleProps = Pick<PropsRuntime<'root'>, 'useSessions'> & PropsLocale<'common'>
  & InjectFace<{ hooks: { commandTarget: HostObservable<SessionId | undefined> } }>

type FrameSlots = typeof SHELL_STAGE_SLOT | typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT | 'shell.bottom' | 'shell.overlay'
type FrameProps = TitleProps & PropsRenderSlots<FrameSlots>
  & InjectFace<{ hooks: { barButtons: HostObservable<ReadonlySet<string>> } }>
  & { readonly overlays: OverlaysProps }

function WindowTitle({ useCommandTarget, useSessions, t }: TitleProps) {
  const product = process.env.DSH_CLIENT_TITLE ?? t('brand.localBuild')
  const target = useCommandTarget(id => id)
  const title = useSessions(list => target === undefined ? undefined : list.byId[target]?.displayTitle)
  useEffect(() => {
    document.title = title ? `${title} — ${product}` : product
    return () => { document.title = product }
  }, [title, product])
  return null
}

/**
 * How much of each window edge the bars take and how far past it cards fade in, for the canvas to fade cards under
 * the bars (S11 1.3), and where the bar at the bottom centre goes to clear the bottom bar. An edge without a bar
 * takes nothing and fades nothing.
 * @param layout - the buttons as drawn.
 * @returns the CSS variables written on the frame.
 */
function barInsets(layout: BarLayout): CSSProperties {
  const px = (value: number) => `${String(value)}px`
  const drawn = (edge: BarEdge) => hasButtons(layout[edge])
  const bottom = drawn('bottom') ? BOTTOM_BAR_PX : 0
  return {
    '--oa-bar-top': px(TOP_ROW_PX),
    '--oa-bar-top-fade': px(TOP_FADE_PX),
    '--oa-bar-left': px(drawn('left') ? SIDE_BAR_PX : 0),
    '--oa-bar-left-fade': px(drawn('left') ? EDGE_FADE_PX : 0),
    '--oa-bar-right': px(drawn('right') ? SIDE_BAR_PX : 0),
    '--oa-bar-right-fade': px(drawn('right') ? EDGE_FADE_PX : 0),
    '--oa-bar-bottom': px(bottom),
    '--oa-bar-bottom-fade': px(drawn('bottom') ? EDGE_FADE_PX : 0),
    '--toast-bottom': px(bottom + TOAST_GAP_PX),
  } as CSSProperties
}

/** The buttons at the two ends of one bar. */
function Segments({ edge, row, before, renderSlot }: {
  readonly edge: BarEdge
  readonly row: BarRow
  readonly before?: ReactNode
} & PropsRenderSlots<typeof BAR_BUTTON_SLOT>) {
  const button = (id: string) => <Fragment key={id}>{renderSlot(BAR_BUTTON_SLOT, { edge }, { only: id })}</Fragment>
  return <>
    <span className={css.segment}>{before}{row.start.map(button)}</span>
    <span className={`${css.segment} ${css.end}`}>{row.end.map(button)}</span>
  </>
}

/**
 * The top row and the bars with buttons on them. The top row is always there: the canvas button first, then, after
 * a divider, the buttons of its start.
 */
function Bars({ layout, renderSlot }: { readonly layout: BarLayout } & PropsRenderSlots<typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT>) {
  const canvasFirst = <>
    {renderSlot(BAR_CANVAS_SLOT, {})}
    {layout.top.start.length > 0 && <span className={css.divider} aria-hidden='true' />}
  </>
  const sideEdges = (['left', 'right', 'bottom'] as const).filter(edge => hasButtons(layout[edge]))
  return <>
    <div className={css.topRow} {...{ [BAR_ATTRIBUTE]: 'top' }}>
      <Segments edge='top' row={layout.top} before={canvasFirst} renderSlot={renderSlot} />
    </div>
    {sideEdges.map(edge => <div key={edge} className={css.bar} {...{ [BAR_ATTRIBUTE]: edge }}>
      <Segments edge={edge} row={layout[edge]} renderSlot={renderSlot} />
    </div>)}
  </>
}

/** Render the extension slots owned by the shell.
 * @param props - Root hooks, localized copy and child slot renderer.
 * @returns Full-window stage, the top row and the bars with buttons, bottom row, overlays, the bar at the bottom centre
 *   and the confirmation.
 */
export function ShellFrame({ renderSlot, overlays, useBarButtons, ...title }: FrameProps) {
  const registered = useBarButtons(ids => ids)
  const layout = useMemo(() => placedLayout(DEFAULT_BAR_LAYOUT, registered), [registered])
  return <div className={css.frame} style={barInsets(layout)}>
    <WindowTitle {...title} />
    <div className={css.stage}>{renderSlot(SHELL_STAGE_SLOT, {})}</div>
    <Bars layout={layout} renderSlot={renderSlot} />
    <div data-shell-bottom className={css.bottom}>{renderSlot('shell.bottom', {})}</div>
    <div data-shell-overlay className={css.overlay}>{renderSlot('shell.overlay', {})}</div>
    <ToastBar toasts={overlays.toasts} t={overlays.t} />
    <ConfirmDialog confirm={overlays.confirm} t={overlays.t} />
  </div>
}
