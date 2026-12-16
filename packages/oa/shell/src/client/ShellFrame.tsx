/** The stage fills the window. Island controls and overlay owners stay above it. */
import { useEffect } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ISLAND_ATTRIBUTE, ISLAND_CANVAS_SLOT, ISLAND_ITEM_SLOT, SHELL_STAGE_SLOT } from '../contract.ts'
import { ConfirmDialog, ToastBar, type OverlaysProps } from './Overlays.tsx'
import css from './ShellFrame.module.css'

type TitleProps = Pick<PropsRuntime<'root'>, 'useSessions'> & PropsLocale<'common'>
  & InjectFace<{ hooks: { commandTarget: HostObservable<SessionId | undefined> } }>

type FrameProps = TitleProps & PropsRenderSlots<typeof SHELL_STAGE_SLOT | typeof ISLAND_CANVAS_SLOT | typeof ISLAND_ITEM_SLOT | 'shell.bottom' | 'shell.overlay'>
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

/** Render the extension slots owned by the shell.
 * @param props - Root hooks, localized copy and child slot renderer.
 * @returns Full-window stage, island (grip, canvas, divider, items), bottom row, overlays, the bar at the bottom centre and
 *   the confirmation.
 */
export function ShellFrame({ renderSlot, overlays, ...title }: FrameProps) {
  return <div className={css.frame}>
    <WindowTitle {...title} />
    <div className={css.stage}>{renderSlot(SHELL_STAGE_SLOT, {})}</div>
    <div className={css.island} {...{ [ISLAND_ATTRIBUTE]: '' }}>
      <span className={css.grip} aria-hidden='true' />
      {renderSlot(ISLAND_CANVAS_SLOT, {})}
      <span className={css.divider} aria-hidden='true' />
      {renderSlot(ISLAND_ITEM_SLOT, {})}
    </div>
    <div data-shell-bottom className={css.bottom}>{renderSlot('shell.bottom', {})}</div>
    <div data-shell-overlay className={css.overlay}>{renderSlot('shell.overlay', {})}</div>
    <ToastBar toasts={overlays.toasts} t={overlays.t} />
    <ConfirmDialog confirm={overlays.confirm} t={overlays.t} />
  </div>
}
