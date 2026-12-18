/** The stage fills the window. The four bars (S11 一) and the overlay owners stay above it. */
import { useEffect, useMemo, type CSSProperties } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SHELL_STAGE_SLOT, type BAR_BUTTON_SLOT, type BAR_CANVAS_SLOT, type BarEdge, type BarInsets } from '../contract.ts'
import { placedLayout, type RegisteredBarButtons } from './bar-layout.ts'
import type { BarLayout, BarVisibility } from '../contract.ts'
import type { BarButtonDescriptions } from './bar-buttons.ts'
import type { HostReach } from './bar-offline.ts'
import { BarChooser } from './BarChooser.tsx'
import { BootLookKeeper, type BootLookSource } from './boot-look.tsx'
import { Bars, type BarActions } from './Bars.tsx'
import { ConfirmDialog, ToastBar, type OverlaysProps } from './Overlays.tsx'
import css from './ShellFrame.module.css'

/** The bar at the bottom centre sits this far above the window's bottom, or above the bottom bar (S11 1.8). */
const TOAST_GAP_PX = 18
/**
 * How far past a bar cards fade in under it, the same on all four edges (S11 1.3, owner 2026-12-18: opaque to 40 at the
 * top and gone by 56), so a card against a bar loses only a narrow strip.
 */
const BAR_FADE_PX = 16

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
      barInsets: HostObservable<BarInsets>
      hostReach: HostObservable<HostReach>
      isCanvasButtonDrawn: HostObservable<boolean>
    }
  }>
  & { readonly overlays: OverlaysProps; readonly bars: BarControl; readonly bootLook: Omit<BootLookSource, 'layout' | 'isHidden'> }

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
 * The bars' insets as CSS variables on the frame, for the canvas to fade cards under the bars (S11 1.3) and the bar at
 * the bottom centre to clear the bottom bar: what each edge's bar takes and how far past it cards fade in. An edge
 * without a bar takes nothing and fades nothing.
 * @param insets - what the bars take, from the same model as `ctx.barInsets`.
 * @returns the CSS variables written on the frame.
 */
function insetVariables(insets: BarInsets): CSSProperties {
  const px = (value: number) => `${String(value)}px`
  const fade = (inset: number) => px(inset > 0 ? BAR_FADE_PX : 0)
  return {
    '--oa-bar-top': px(insets.top),
    '--oa-bar-top-fade': px(BAR_FADE_PX),
    '--oa-bar-left': px(insets.left),
    '--oa-bar-left-fade': fade(insets.left),
    '--oa-bar-right': px(insets.right),
    '--oa-bar-right-fade': fade(insets.right),
    '--oa-bar-bottom': px(insets.bottom),
    '--oa-bar-bottom-fade': fade(insets.bottom),
    '--toast-bottom': px(insets.bottom + TOAST_GAP_PX),
  } as CSSProperties
}

/** Render the extension slots owned by the shell.
 * @param props - Root hooks, localized copy and child slot renderer.
 * @returns Full-window stage, the top row and the bars with buttons, bottom row, overlays, the bar at the bottom centre
 *   and the confirmation.
 */
export function ShellFrame({
  renderSlot, overlays, bars, bootLook, useBarButtons, useBarLayout, useBarChooser, useBarVisibility, useBarButtonDescriptions,
  useBarInsets, useHostReach, useIsCanvasButtonDrawn, useContextMenu, ...title
}: FrameProps) {
  const menus = useContextMenu()
  const registered = useBarButtons(buttons => buttons)
  const wanted = useBarLayout(value => value)
  const isChoosing = useBarChooser(value => value)
  const visibility = useBarVisibility(value => value)
  const descriptions = useBarButtonDescriptions(value => value)
  const layout = useMemo(() => placedLayout(wanted, registered), [wanted, registered])
  const barInsets = useBarInsets(value => value)
  const insets = useMemo(() => insetVariables(barInsets), [barInsets])
  const reach = useHostReach(value => value)
  const isCanvasButtonDrawn = useIsCanvasButtonDrawn(value => value)
  return <div className={css.frame} style={insets}>
    <WindowTitle {...title} />
    <div className={css.stage}>{renderSlot(SHELL_STAGE_SLOT, {})}</div>
    <Bars
      placed={layout} visibility={visibility} reach={reach} isCanvasButtonDrawn={isCanvasButtonDrawn} actions={bars} menus={menus}
      t={overlays.t} renderSlot={renderSlot}
    />
    <div data-shell-bottom className={css.bottom}>{renderSlot('shell.bottom', {})}</div>
    <div data-shell-overlay className={css.overlay}>{renderSlot('shell.overlay', {})}</div>
    <ToastBar toasts={overlays.toasts} t={overlays.t} />
    <ConfirmDialog confirm={overlays.confirm} t={overlays.t} />
    <BootLookKeeper layout={wanted} isHidden={visibility.isHidden} {...bootLook} />
    {isChoosing && <BarChooser
      layout={wanted} registered={registered} descriptions={descriptions} placeOn={bars.placeOn} close={bars.closeChooser}
      t={overlays.t}
    />}
  </div>
}
