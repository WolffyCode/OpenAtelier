/** The stage fills the window. The four bars (S11 一) and the overlay owners stay above it. */
import { useEffect, useMemo, type CSSProperties } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SHELL_STAGE_SLOT, type BAR_BUTTON_SLOT, type BAR_CANVAS_SLOT, type BarEdge } from '../contract.ts'
import {
  BOTTOM_BAR_PX, SIDE_BAR_PX, TOP_ROW_PX, hasButtons, placedLayout, type BarLayout, type RegisteredBarButtons,
} from './bar-layout.ts'
import { shownLayout, type BarVisibility } from './bar-visibility.ts'
import type { BarButtonDescriptions } from './bar-buttons.ts'
import { BarChooser } from './BarChooser.tsx'
import { Bars, type BarActions } from './Bars.tsx'
import { ConfirmDialog, ToastBar, type OverlaysProps } from './Overlays.tsx'
import css from './ShellFrame.module.css'

/** The bar at the bottom centre sits this far above the window's bottom, or above the bottom bar (S11 1.8). */
const TOAST_GAP_PX = 18
/** How far past the top row cards fade in under it (S11 1.3: opaque to 40, gone by 76). */
const TOP_FADE_PX = 36
/** How far past a side or bottom bar cards fade in under it. */
const EDGE_FADE_PX = 32

type TitleProps = Pick<PropsRuntime<'root'>, 'useSessions'> & PropsLocale<'common'>
  & InjectFace<{ hooks: { commandTarget: HostObservable<SessionId | undefined> } }>

type FrameSlots = typeof SHELL_STAGE_SLOT | typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT | 'shell.bottom' | 'shell.overlay'
type FrameProps = TitleProps & PropsRenderSlots<FrameSlots> & Pick<PropsRuntime<'root'>, 'useContextMenu'>
  & InjectFace<{
    hooks: {
      barButtons: HostObservable<RegisteredBarButtons>
      barLayout: HostObservable<BarLayout>
      barChooser: HostObservable<boolean>
      barVisibility: HostObservable<BarVisibility>
      barButtonDescriptions: HostObservable<BarButtonDescriptions>
    }
  }>
  & { readonly overlays: OverlaysProps; readonly bars: BarControl }

/** What the frame's bars and 「栏里放什么…」 change, held by the shell. */
export interface BarControl extends BarActions {
  /** Put a button on an edge's bar, or off the bars with undefined. */
  readonly placeOn: (id: string, edge: BarEdge | undefined) => void
  readonly closeChooser: () => void
}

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

/** Render the extension slots owned by the shell.
 * @param props - Root hooks, localized copy and child slot renderer.
 * @returns Full-window stage, the top row and the bars with buttons, bottom row, overlays, the bar at the bottom centre
 *   and the confirmation.
 */
export function ShellFrame({
  renderSlot, overlays, bars, useBarButtons, useBarLayout, useBarChooser, useBarVisibility, useBarButtonDescriptions,
  useContextMenu, ...title
}: FrameProps) {
  const menus = useContextMenu()
  const registered = useBarButtons(buttons => buttons)
  const wanted = useBarLayout(value => value)
  const isChoosing = useBarChooser(value => value)
  const visibility = useBarVisibility(value => value)
  const descriptions = useBarButtonDescriptions(value => value)
  const layout = useMemo(() => placedLayout(wanted, registered), [wanted, registered])
  // A peeking bar shows over the cards: the canvas keeps the room it had with the bars hidden.
  const insets = useMemo(() => barInsets(shownLayout(layout, { isHidden: visibility.isHidden, peeking: undefined })),
    [layout, visibility.isHidden])
  return <div className={css.frame} style={insets}>
    <WindowTitle {...title} />
    <div className={css.stage}>{renderSlot(SHELL_STAGE_SLOT, {})}</div>
    <Bars placed={layout} visibility={visibility} actions={bars} menus={menus} t={overlays.t} renderSlot={renderSlot} />
    <div data-shell-bottom className={css.bottom}>{renderSlot('shell.bottom', {})}</div>
    <div data-shell-overlay className={css.overlay}>{renderSlot('shell.overlay', {})}</div>
    <ToastBar toasts={overlays.toasts} t={overlays.t} />
    <ConfirmDialog confirm={overlays.confirm} t={overlays.t} />
    {isChoosing && <BarChooser
      layout={wanted} registered={registered} descriptions={descriptions} placeOn={bars.placeOn} close={bars.closeChooser}
      t={overlays.t}
    />}
  </div>
}
