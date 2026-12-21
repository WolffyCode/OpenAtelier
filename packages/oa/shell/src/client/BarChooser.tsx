/** Per-canvas placement. Only the real bars run the registered commands. @module */
import { useCallback, useRef, useSyncExternalStore, type KeyboardEvent } from 'react'
import { Tooltip, useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { V1_METRICS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { BarLayout, BarEdge, BarSegment } from '../contract.ts'
import { placedLayout, spotOf, type RegisteredBarButtons } from './bar-layout.ts'
import { UNDESCRIBED_ICON, buttonName, type BarButtonDescriptions } from './bar-buttons.ts'
import { trayGroups, type BarChooserModel, type FocusCell } from './bar-chooser-model.ts'
import { BarPreview } from './BarPreview.tsx'
import { useBarDrag } from './use-bar-drag.ts'
import type { ShellLocaleKey } from './locales.ts'
import css from './BarChooser.module.css'

export interface BarChooserProps {
  readonly layout: BarLayout
  readonly registered: RegisteredBarButtons
  readonly descriptions: BarButtonDescriptions
  readonly model: BarChooserModel
  readonly keys: HostObservable<ReadonlyMap<string, readonly string[]>>
  readonly t: Translate<ShellLocaleKey>
}

function useSnapshot<T>(source: HostObservable<T>) {
  const subscribe = useCallback((notify: () => void) => source.subscribe(notify), [source])
  return useSyncExternalStore(subscribe, () => source.getSnapshot())
}

function focusCell(item: HTMLElement): FocusCell {
  const id = item.dataset.button
  const zone = item.closest<HTMLElement>('[data-zone]')
  if (id) return { type: zone ? 'placed' : 'tray', id }
  return { type: 'zone', edge: zone?.dataset.zone as BarEdge, segment: zone?.dataset.segment as BarSegment | undefined }
}

const CELLS = '[data-button], [data-target]'

function navigate(event: KeyboardEvent<HTMLDivElement>, model: BarChooserModel) {
  if (!(event.target instanceof HTMLElement) || !event.target.matches(CELLS)) return
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const key = event.key
  if (key === 'Delete' || key === 'Backspace' || key === 'Enter') {
    event.preventDefault()
    if (event.repeat) return
    if (key === 'Enter') model.activateFocus()
    else model.removeFocused()
    return
  }
  if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'ArrowLeft' && key !== 'ArrowRight') return
  event.preventDefault()
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(CELLS)]
  const boxes = items.map((item) => {
    const rect = item.getBoundingClientRect()
    return { cell: focusCell(item), x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  model.moveFocus(key, boxes)
  const next = boxes.findIndex(box => box.cell === model.focus.getSnapshot())
  items[next]?.focus()
}

/**
 * @param props - the window's controls and registered button descriptions.
 * @returns the live placement preview and remaining buttons.
 */
export function BarChooser({ layout, registered, descriptions, model, keys, t }: BarChooserProps) {
  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, true, model.escape)
  const active = useSnapshot(model.state)
  const catalog = useSnapshot(keys)
  const { indicator, handlers } = useBarDrag(model)
  const dragging = active.kind === 'dragging'
  const groups = trayGroups(registered, descriptions, layout)

  function glyph(id: string) {
    const info = descriptions.get(id)
    return <span className={css.glyph} style={info?.color ? { color: paletteVar(info.color) } : undefined}>
      <Icon name={info?.icon ?? UNDESCRIBED_ICON} size={16} />
    </span>
  }

  const button = useCallback((id: string, part?: 'start' | 'end') => {
    const info = descriptions.get(id)
    const label = buttonName(id, registered, t)
    const picked = active.kind === 'picked' && active.id === id
    const shortcut = info?.command ? catalog.get(info.command) : undefined
    return <span className={css.item} key={id}>
      <Tooltip label={label} shortcutKeys={shortcut ?? []} side="top" portal disabled={dragging}>
        <button type="button" data-button={id} data-part={part} aria-label={label} aria-pressed={picked}
          data-lifted={dragging && active.id === id || undefined}
          className={part ? css.placed : css.tile}
          onClick={(event) => {
            if (part && active.kind === 'picked' && !spotOf(layout, active.id)) return
            event.stopPropagation()
            model.pick(id)
          }}>
          {part && id === 'zoom' && <span className={css.zoom}>100%</span>}
          {part && id !== 'zoom' && glyph(id)}
          {!part && <><span className={css.square}>{glyph(id)}</span><span className={css.name}>{label}</span></>}
        </button>
      </Tooltip>
      {part && picked && <button type="button" className={css.remove} aria-label={t('bar.remove')}
        onClick={(event) => { event.stopPropagation(); model.removePicked() }}><Icon name="general/close" size={12} /></button>}
    </span>
  }, [active, catalog, descriptions, dragging, layout, model, registered, t])

  return <div className={`${V1_METRICS_CLASS} ${css.backdrop}`}>
    <div className={css.mask} aria-hidden="true" onClick={model.close} />
    <div ref={panel} tabIndex={-1} className={css.panel} role="dialog" aria-modal="true" aria-label={t('chooser.title')}
      data-shortcut-modal="bar-chooser" onFocus={(event) => {
        if (event.target.matches(CELLS)) model.setFocus(focusCell(event.target))
      }} onKeyDown={(event) => { navigate(event, model) }} {...handlers}>
      <div className={css.head}>
        <span className={css.title}>{t('chooser.title')}</span>
        <small className={css.sub}>{t('chooser.sub')}</small>
        <button type="button" className={css.close} aria-label={t('chooser.close')} onClick={model.close}>
          <Icon name="general/close" size={16} />
        </button>
      </div>
      <div className={css.body}>
        <BarPreview layout={placedLayout(layout, registered)} model={model} active={active} line={indicator.line}
          button={button} t={t} />
        <div className={css.tray} data-tray="">
          {groups.map(group => <div key={group.group} data-group={group.group} className={css.group}>
            <div className={css.caption}>{t(`chooser.${group.group}`)}
              {group.group === 'cards' && <small>{t('chooser.add')}</small>}
            </div>
            <div className={css.items}>{group.ids.map(id => button(id))}
              {!group.ids.length && <span className={css.empty}>{t('chooser.empty')}</span>}
            </div>
          </div>)}
        </div>
      </div>
      <div className={css.foot}>
        <button type="button" onClick={() => { model.reset() }}>{t('bar.reset')}</button>
        <span className={css.hint}>{t('chooser.hint')}</span>
        <button type="button" className={css.done} onClick={model.close}>{t('chooser.done')}</button>
      </div>
    </div>
    {dragging && <div className={css.ghost} style={{ left: indicator.left, top: indicator.top }}>{glyph(active.id)}</div>}
  </div>
}
