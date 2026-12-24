/** The stage fills the window. The four bars (S11 一) and the overlay owners stay above it. */
import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react'
import { CodeLookProvider } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SHELL_STAGE_SLOT, type BAR_BUTTON_SLOT, type BAR_CANVAS_SLOT, type BarInsets } from '../contract.ts'
import { placedLayout, type RegisteredBarButtons } from './bar-layout.ts'
import type { BarLayout, BarVisibility } from '../contract.ts'
import type { BarButtonDescriptions } from './bar-buttons.ts'
import type { HostReach } from './bar-offline.ts'
import type { BarChooserModel } from './bar-chooser-model.ts'
import { BarChooser } from './BarChooser.tsx'
import { BootLookKeeper, type BootLookSource } from './boot-look.tsx'
import { Bars, type BarActions } from './Bars.tsx'
import { ConfirmDialog, ToastBar, type OverlaysProps } from './Overlays.tsx'
import css from './ShellFrame.module.css'

/** The bar at the bottom centre sits this far above the window's bottom, or above the bottom bar (S11 1.8). */
const TOAST_GAP_PX = 18

type TitleProps = Pick<PropsRuntime<'root'>, 'useSessions'> & PropsLocale<'common'>
  & InjectFace<{ hooks: { commandTarget: HostObservable<SessionId | undefined> } }>

type FrameSlots = typeof SHELL_STAGE_SLOT | typeof BAR_CANVAS_SLOT | typeof BAR_BUTTON_SLOT | 'shell.bottom' | 'shell.overlay'
type FrameProps = TitleProps & PropsRenderSlots<FrameSlots> & Pick<PropsRuntime<'root'>, 'useContextMenu' | 'useTheme'>
  & InjectFace<{
    hooks: {
      barButtons: HostObservable<RegisteredBarButtons>
      barLayout: HostObservable<BarLayout>
      barChooser: HostObservable<boolean>
      barVisibility: HostObservable<BarVisibility>
      barsAside: HostObservable<boolean>
      barButtonDescriptions: HostObservable<BarButtonDescriptions>
      barInsets: HostObservable<BarInsets>
      hostReach: HostObservable<HostReach>
      isCanvasButtonDrawn: HostObservable<boolean>
    }
  }>
  & { readonly overlays: OverlaysProps; readonly bars: BarControl; readonly bootLook: Omit<BootLookSource, 'layout' | 'isHidden'> }

/** What the frame's bars and 「栏里放什么…」 change, held by the shell. */
export interface BarControl extends BarActions {
  readonly chooser: BarChooserModel
  readonly keys: HostObservable<ReadonlyMap<string, readonly string[]>>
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

/** Code is drawn by the public settings wherever a component does not draw it by its own. */
function PublicCodeLook({ useTheme, children }: Pick<FrameProps, 'useTheme'> & { readonly children: ReactNode }) {
  return <CodeLookProvider look={useTheme(theme => theme.codeLook)}>{children}</CodeLookProvider>
}

/**
 * The bars' insets as CSS variables on the frame, for the canvas to cut cards under the bars (S11 1.3) and the bar at
 * the bottom centre to clear the bottom bar: what each edge's bar takes, and the line cards are cut at. An edge without
 * a bar takes nothing and cuts nothing.
 * @param insets - what the bars take, from the same model as `ctx.barInsets`.
 * @returns the CSS variables written on the frame.
 */
function insetVariables(insets: BarInsets): CSSProperties {
  const px = (value: number) => `${String(value)}px`
  const { clip } = insets
  return {
    '--oa-bar-top': px(insets.top),
    '--oa-bar-left': px(insets.left),
    '--oa-bar-right': px(insets.right),
    '--oa-bar-bottom': px(insets.bottom),
    '--oa-clip-top': px(clip.top),
    '--oa-clip-left': px(clip.left),
    '--oa-clip-right': px(clip.right),
    '--oa-clip-bottom': px(clip.bottom),
    '--toast-bottom': px(insets.bottom + TOAST_GAP_PX),
  } as CSSProperties
}

/** Render the extension slots owned by the shell.
 * @param props - Root hooks, localized copy and child slot renderer.
 * @returns Full-window stage, the top row and the bars with buttons, bottom row, overlays, the bar at the bottom centre
 *   and the confirmation.
 */
export function ShellFrame({
  renderSlot, overlays, bars, bootLook, useBarButtons, useBarLayout, useBarChooser, useBarVisibility, useBarsAside,
  useBarButtonDescriptions, useBarInsets, useHostReach, useIsCanvasButtonDrawn, useContextMenu, useTheme, ...title
}: FrameProps) {
  const menus = useContextMenu()
  const registered = useBarButtons(buttons => buttons)
  const wanted = useBarLayout(value => value)
  const isChoosing = useBarChooser(value => value)
  const visibility = useBarVisibility(value => value)
  const isAside = useBarsAside(value => value)
  const descriptions = useBarButtonDescriptions(value => value)
  const layout = useMemo(() => placedLayout(wanted, registered), [wanted, registered])
  const barInsets = useBarInsets(value => value)
  const insets = useMemo(() => insetVariables(barInsets), [barInsets])
  const reach = useHostReach(value => value)
  const isCanvasButtonDrawn = useIsCanvasButtonDrawn(value => value)
  return <PublicCodeLook useTheme={useTheme}><div className={css.frame} style={insets}>
    <WindowTitle {...title} />
    <div className={css.stage}>{renderSlot(SHELL_STAGE_SLOT, {})}</div>
    <Bars
      descriptions={descriptions}
      placed={layout} visibility={visibility} isAside={isAside} reach={reach} isCanvasButtonDrawn={isCanvasButtonDrawn} actions={bars}
      menus={menus} t={overlays.t} renderSlot={renderSlot}
    />
    <div data-shell-bottom className={css.bottom}>{renderSlot('shell.bottom', {})}</div>
    <div data-shell-overlay className={css.overlay}>{renderSlot('shell.overlay', {})}</div>
    <ToastBar toasts={overlays.toasts} t={overlays.t} />
    <ConfirmDialog confirm={overlays.confirm} t={overlays.t} />
    <BootLookKeeper layout={wanted} isHidden={visibility.isHidden} {...bootLook} />
    {isChoosing && <BarChooser
      layout={wanted} registered={registered} descriptions={descriptions} model={bars.chooser} keys={bars.keys}
      t={overlays.t}
    />}
  </div></PublicCodeLook>
}
