/**
 * 「栏里放什么…」 (S11 1.4 第 4 条): every registered button with where it is (top, left, right, bottom, or off the
 * bars) and how to reach it off the bars; the canvas button fixed at the top left; plugins' buttons in their own group;
 * a preview of the window. Choosing a place changes the layout at once.
 * @module
 */
import { useRef } from 'react'
import { IconCloseOutlineRegular, useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { BAR_BUTTON_IDS, type BarEdge } from '../contract.ts'
import { BAR_EDGES, spotOf, type BarLayout, type RegisteredBarButtons } from './bar-layout.ts'
import type { ShellLocaleKey } from './locales.ts'
import css from './BarChooser.module.css'

/** The built-in buttons in the order the dialog lists them. */
const BUILT_IN_ORDER = Object.values(BAR_BUTTON_IDS)
type BuiltIn = typeof BUILT_IN_ORDER[number]

/** Each built-in button's icon, as it shows on the bar. */
const BUILT_IN_ICONS: Record<BuiltIn, IconName> = {
  sessions: 'oi/toolwindows/agents',
  'new-session': 'session-new',
  search: 'general/search',
  notifications: 'toolwindows/notifications',
  settings: 'general/settings',
  zoom: 'image/fitContent',
}

/** A plugin's button has no icon of the shell's; the row shows a generic one. */
const PLUGIN_ICON: IconName = 'general/layout'

/** What the dialog changes and reads. */
export interface BarChooserProps {
  readonly layout: BarLayout
  readonly registered: RegisteredBarButtons
  /** Put a button on an edge's bar, or take it off with undefined. */
  readonly placeOn: (id: string, edge: BarEdge | undefined) => void
  readonly close: () => void
  readonly t: Translate<ShellLocaleKey>
}

const isBuiltIn = (id: string): id is BuiltIn => (BUILT_IN_ORDER as readonly string[]).includes(id)

/** One button's row: icon, name, how to reach it off the bars, and the five places. */
function ButtonRow({ id, name, icon, way, layout, placeOn, t }: {
  readonly id: string
  readonly name: string
  readonly icon: IconName
  readonly way: string | undefined
} & Pick<BarChooserProps, 'layout' | 'placeOn' | 't'>) {
  const current = spotOf(layout, id)?.edge
  const places: readonly (BarEdge | undefined)[] = [...BAR_EDGES, undefined]
  return <div className={css.row} data-oa-chooser-row={id}>
    <Icon name={icon} className={css.rowIcon} />
    <span className={css.rowText}>
      <span className={css.name}>{name}</span>
      {way !== undefined && <span className={css.way}>{t('chooser.without', { way })}</span>}
    </span>
    <span className={css.places} role='radiogroup' aria-label={name}>
      {places.map((edge) => {
        const isOn = edge === current
        return <button
          key={edge ?? 'none'}
          type='button'
          role='radio'
          aria-checked={isOn}
          className={css.place}
          onClick={() => { if (!isOn) placeOn(id, edge) }}
        >
          {t(edge === undefined ? 'chooser.place.none' : `chooser.place.${edge}`)}
        </button>
      })}
    </span>
  </div>
}

/** The window in small: the bars with buttons on them, a dot per button. */
function Preview({ layout, t }: Pick<BarChooserProps, 'layout' | 't'>) {
  return <div className={css.previewBox}>
    <span className={css.sec}>{t('chooser.preview')}</span>
    <div className={css.preview} aria-hidden='true'>
      {BAR_EDGES.map((edge) => {
        const row = layout[edge]
        const count = row.start.length + row.end.length
        if (edge !== 'top' && count === 0) return null
        return <span key={edge} className={css.miniBar} data-edge={edge}>
          {edge === 'top' && <i className={css.miniCanvas} />}
          {row.start.map(id => <i key={id} />)}
          <span className={css.miniGap} />
          {row.end.map(id => <i key={id} />)}
        </span>
      })}
    </div>
  </div>
}

/**
 * The dialog.
 * @param props - the layout, the registered buttons, what a choice does, closing and the copy.
 * @returns the dialog over a dimmed window.
 */
export function BarChooser({ layout, registered, placeOn, close, t }: BarChooserProps) {
  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, true, close)
  const builtIns = BUILT_IN_ORDER.filter(id => registered.has(id))
  const plugins = [...registered.keys()].filter(id => !isBuiltIn(id))
  return <div className={css.backdrop}>
    <div className={css.mask} aria-hidden='true' onClick={close} />
    <div ref={panel} tabIndex={-1} className={css.panel} role='dialog' aria-modal='true' aria-label={t('chooser.title')}
      data-shortcut-modal='bar-chooser'>
      <div className={css.head}>
        <span className={css.title}>{t('chooser.title')}</span>
        <small className={css.sub}>{t('chooser.sub')}</small>
        <button type='button' className={css.close} aria-label={t('chooser.close')} onClick={close}>
          <IconCloseOutlineRegular size={16} />
        </button>
      </div>
      <div className={css.body}>
        <div className={css.rows}>
          <div className={css.row} data-oa-chooser-row='canvas'>
            <Icon name='canvas-default' className={css.rowIcon} />
            <span className={css.rowText}>
              <span className={css.name}>{t('chooser.canvas')}</span>
              <span className={css.way}>{t('chooser.canvasFixed')}</span>
            </span>
          </div>
          {builtIns.map(id => <ButtonRow
            key={id} id={id} name={t(`button.${id}`)} icon={BUILT_IN_ICONS[id]} way={t(`way.${id}`)}
            layout={layout} placeOn={placeOn} t={t}
          />)}
          {plugins.length > 0 && <span className={css.sec}>{t('chooser.plugins')}</span>}
          {plugins.map(id => <ButtonRow
            key={id} id={id} name={registered.get(id) ?? id} icon={PLUGIN_ICON} way={undefined}
            layout={layout} placeOn={placeOn} t={t}
          />)}
        </div>
        <Preview layout={layout} t={t} />
      </div>
    </div>
  </div>
}
