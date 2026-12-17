/**
 * The zoom chip on the bars and the zoom bar at the top of its menu (S11 1.2, 1.6; S14 图 07). The chip writes the
 * zoom in whole percents and opens the zoom menu from the bar into the canvas; the bar zooms out and in a step at a
 * time. Both read the camera and send it commands.
 * @module
 */
import type { MouseEvent } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { towardCanvas, type BarButtonProps } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CanvasMode } from '../../extent.ts'
import type { Camera } from '../../layout/world.ts'
import { ZOOM_CHIP_LEADING_SLOT } from '../../contract.ts'
import css from './Zoom.module.css'

type Copy = PropsLocale<'oaCanvas'>

/** Zoom 1 is written 100%. */
const PERCENT = 100

/** What the zoom chip injects: the camera, the canvas mode, whether its menu is open, and what a press does. */
export type ZoomChipInjected = {
  /** Open the zoom menu from the chip, or shut it when it is open. */
  readonly toggleMenu: (chip: HTMLElement) => void
  readonly hooks: {
    readonly camera: HostObservable<Camera>
    readonly mode: HostObservable<CanvasMode>
    readonly isZoomMenuOpen: HostObservable<boolean>
  }
}

/**
 * The zoom chip (S11 1.2): 24 high, at least 40 wide, the zoom in tabular digits; framed in the accent while its menu
 * is open. Where only the unlimited canvas zooms a lock goes before the zoom, above it on a side bar (S14 四).
 * @param props - the bar's edge, the camera, the mode, the menu and the copy.
 * @returns the chip.
 */
export function ZoomChip({
  edge, toggleMenu, useCamera, useMode, useIsZoomMenuOpen, renderSlot, t,
}: BarButtonProps & InjectFace<ZoomChipInjected> & PropsRenderSlots<typeof ZOOM_CHIP_LEADING_SLOT> & Copy) {
  const percent = useCamera(camera => Math.round(camera.zoom * PERCENT))
  const isLocked = useMode(mode => mode !== 'free')
  const isOpen = useIsZoomMenuOpen(value => value)
  const press = (event: MouseEvent<HTMLButtonElement>) => { toggleMenu(event.currentTarget) }
  const label = isLocked ? t('zoom.lockedLabel', { percent }) : t('zoom.label', { percent })
  const isSideBar = edge === 'left' || edge === 'right'
  // What the canvas puts before the chip (「叠着 N」, S10 二) goes along wherever the chip is; the lock is the chip's own
  // and goes before its zoom (S14 四).
  return <span className={css.unit} data-vertical={isSideBar ? '' : undefined}>
    {renderSlot(ZOOM_CHIP_LEADING_SLOT, { edge })}
    <Tooltip label={label} side={towardCanvas(edge)}>
      <button
        type='button'
        className={css.chip}
        data-oa-zoom-chip=''
        data-locked={isLocked ? '' : undefined}
        data-side-bar={isSideBar ? '' : undefined}
        // The shared menu leaves a press here to the chip, which shuts the menu it opened.
        data-context-menu-trigger=''
        aria-haspopup='menu'
        aria-expanded={isOpen}
        aria-label={label}
        onClick={press}
      >
        {isLocked && <Icon name='zoom-locked' size={12} className={css.lock} />}
        {percent}%
      </button>
    </Tooltip>
  </span>
}

/** What the zoom bar injects: the camera, the canvas mode and the zoom steps. */
export type ZoomBarInjected = {
  readonly zoomStep: (direction: 1 | -1) => void
  readonly hooks: { readonly camera: HostObservable<Camera>; readonly mode: HostObservable<CanvasMode> }
}

/**
 * The zoom bar, the first row of the zoom menu (S11 1.6): zoom out, the zoom, zoom in. The menu stays open, so a few
 * presses zoom a few steps. Only the unlimited canvas zooms: on the others the bar is greyed and says 「固定 100%」
 * (S14 四).
 * @param props - the camera, the mode, the steps and the copy.
 * @returns the bar.
 */
export function ZoomBar({ zoomStep, useCamera, useMode, t }: InjectFace<ZoomBarInjected> & Copy) {
  const percent = useCamera(camera => Math.round(camera.zoom * PERCENT))
  const isFixed = useMode(mode => mode !== 'free')
  const value = isFixed ? t('zoom.fixed', { percent }) : `${String(percent)}%`
  return <div className={css.bar} data-oa-zoom-bar='' aria-disabled={isFixed}>
    <button type='button' className={css.step} disabled={isFixed} aria-label={t('menu.zoomOut')} onClick={() => { zoomStep(-1) }}>
      <Icon name='oi/general/zoomOut' size={16} />
    </button>
    <span className={css.value}>{value}</span>
    <button type='button' className={css.step} disabled={isFixed} aria-label={t('menu.zoomIn')} onClick={() => { zoomStep(1) }}>
      <Icon name='oi/general/zoomIn' size={16} />
    </button>
  </div>
}
