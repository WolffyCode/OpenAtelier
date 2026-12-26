/** Model segments and the picker. Rows and navigation belong to the card's model. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import type { Column, ComposerModel, Picker, Row, Snapshot } from '@openatelier/chat-composer-model'
import { Switches } from './Switches.tsx'
import { ProfileMenu } from './ProfileMenu.tsx'
import { Links } from './Links.tsx'
import { usePopup } from './popup.ts'
import { lockReasonOf, tellOfTaker, useWords } from './locales.ts'
import css from './Picker.module.css'
import shared from './Composer.module.css'

const columns: Column[] = ['cli', 'supplier', 'model', 'strength']
const markPx = 14
const shortest = 4
const growth = 6.8
/** Heights of a column's rows, and the space kept around the menu, in unscaled pixels. */
const tallestChoices = 174
const shortestChoices = 120
const gap = 8
type Inputs = { snapshot: Snapshot; model: ComposerModel }

function Bars({ count, level }: { count: number; level: number }) {
  const step = growth / Math.max(1, count - 1)
  return <span className={css.bars} aria-hidden="true">
    {Array.from({ length: count }, (_, index) => <i key={index} data-lit={index <= level} style={{ height: shortest + step * index }} />)}
  </span>
}

/** What a row is called: an agent's own connection has no name of its own. */
function namesOf({ official, label, detail }: Row, t: ReturnType<typeof useWords>): { name: string; detail: string | undefined } {
  if (official !== true) return { name: label, detail }
  return { name: t('official'), detail: t('ownLogin') }
}

/** What pressing a row does to a conversation that started. */
function Effect({ picker }: { picker: Picker }) {
  const t = useWords()
  const { applies, handover } = picker
  const supplier = picker.rows.supplier.find(row => row.isSelected)
  if (applies === 'otherSupplier' && supplier !== undefined) {
    return <footer className={css.footer} data-quiet="">{t('otherSupplier', { name: namesOf(supplier, t).name })}</footer>
  }
  if (handover === undefined) return null
  return <footer className={css.footer}>{tellOfTaker('handover.picked', handover, t)}</footer>
}

type MenuProps = Inputs & { picker: Picker; more: () => void; profiles: boolean; show: () => void }

function Menu({ model, picker, snapshot, more, profiles, show }: MenuProps) {
  const t = useWords()
  const panel = useRef<HTMLDivElement>(null)
  const manage = useCallback(() => { model.manage() }, [model])
  const hasMore = snapshot.error !== null || snapshot.switches.some(entry => entry.category !== 'planning')
  useLayoutEffect(() => {
    const menu = panel.current
    const anchor = menu?.parentElement
    const viewport = menu?.closest('[data-conversation-scroll]') ?? menu?.ownerDocument.documentElement
    if (!menu || !anchor || !viewport) return
    function place() {
      if (!menu || !anchor || !viewport) return
      const rect = anchor.getBoundingClientRect()
      const bounds = viewport.getBoundingClientRect()
      const scale = rect.height / anchor.offsetHeight
      if (!scale) return
      const room = bounds.height / scale - 2 * gap
      const before = (rect.top - bounds.top) / scale - gap
      const after = (bounds.bottom - rect.bottom) / scale - gap
      const tallest = Math.max(...Array.from(menu.querySelectorAll<HTMLElement>('[data-choices]'), choices => choices.offsetHeight))
      // What is around the rows has the same height however tall they are, or placing the menu would resize it again and again.
      const chrome = menu.offsetHeight - menu.clientHeight + menu.scrollHeight - tallest
      const below = before < menu.offsetHeight && after > before
      const available = Math.max(shortestChoices, (below ? after : before) - chrome)
      menu.style.setProperty('--choices', String(Math.min(tallestChoices, available)) + 'px')
      menu.style.maxHeight = String(room) + 'px'
      const x = Math.min((bounds.right - rect.right) / scale - gap,
        Math.max(0, menu.offsetWidth - (rect.right - bounds.left) / scale + gap))
      menu.style.right = String(-x) + 'px'
      menu.toggleAttribute('data-below', below)
      menu.style.setProperty('--shift', String(Math.max(0, menu.offsetHeight - (below ? after : before))) + 'px')
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(viewport)
    observer.observe(menu)
    observer.observe(anchor)
    if (!menu.contains(menu.ownerDocument.activeElement)) menu.focus({ preventScroll: true })
    return () => { observer.disconnect() }
  }, [picker.applies, profiles])
  return <MenuSurface role="menu" tabIndex={-1} ref={panel} className={[shared.popover, css.panel].join(' ')}>
    {profiles && model.profiles ? <ProfileMenu model={model} snapshot={snapshot} picker={picker} panel={model.profiles} /> : <>
      <div className={css.grid}>
        {columns.map(column => <div key={column} data-column={column}>
          <div className={css.title}>{t(column)}</div>
          <div className={css.choices} data-choices="">
            <div className={css.list} data-list={column}>
              {picker.rows[column].map((row, index) => {
                const { name, detail } = namesOf(row, t)
                const trouble = row.trouble === undefined ? undefined : t(`trouble.${row.trouble}`)
                const refresh = row.notConnected ? t('checkConnection') : row.problem
                const held = row.contextWindow === undefined ? name : `${name} · ${t('contextWindow')} ${String(row.contextWindow)}`
                const retry = row.isDisabled && snapshot.canRefresh && !!row.problem
                return <div key={row.id} className={css.item}>
                  <button type="button" role="menuitemradio" tabIndex={-1}
                    className={css.row} data-retry={retry} data-trouble={trouble === undefined ? undefined : ''}
                    aria-current={row.isSelected} aria-checked={row.isSelected} disabled={row.isDisabled}
                    title={trouble ?? row.problem ?? detail ?? held} onMouseDown={(event) => { event.preventDefault() }}
                    onClick={() => { model.pick(column, row.id) }}>
                    {column === 'cli' && <CliMark cliId={row.icon} size={markPx} />}
                    <span className={css.name}>{name}{trouble !== undefined && <small className={css.trouble}>{trouble}</small>}</span>
                    {row.isDefault && <small className={css.note}>{t('default')}</small>}
                    {row.contextWindow !== undefined && <small className={[css.note, css.window].join(' ')}>{row.contextWindow}</small>}
                    {column === 'strength' && <Bars level={index} count={picker.rows.strength.length} />}
                  </button>
                  {retry && <button className={css.retry} type="button" disabled={snapshot.isRefreshing}
                    title={refresh} aria-label={t('refresh') + ' ' + name} onClick={() => { void model.refresh() }}>
                    <Icon name="lucide/rotate-ccw" size={12} />
                  </button>}
                </div>
              })}
            </div>
          </div>
        </div>)}
        <Links selection={picker} />
      </div>
      <Effect picker={picker} />
      <div className={css.ends}>
        {model.profiles && <button type="button" className={css.more} data-agent-profiles="" onClick={show}>
          <Icon name="lucide/sliders-horizontal" size={14} />{t('preset.profiles')}
        </button>}
        <button type="button" className={css.more} data-agent-manage="" onClick={manage}>
          <Icon name="lucide/settings" size={14} />{t('manage')}
        </button>
        {hasMore && <button type="button" className={css.more} data-agent-switches="" onClick={more}>
          <Icon name="lucide/sliders-horizontal" size={14} />{t('advanced')}
        </button>}
      </div>
    </>}
  </MenuSurface>
}

/**
 * Keep the picker where it is opened from: open, it stands above that, takes the arrow keys and closes on a press elsewhere.
 * @param props - the model, its snapshot and what opens the picker.
 * @returns both.
 */
export function PickerPlace({ snapshot, model, children }: Inputs & { children: ReactNode }) {
  const { picker } = snapshot
  const isOpen = picker !== null
  const root = useRef<HTMLDivElement>(null)
  const [side, show] = useState<'models' | 'advanced' | 'profiles'>('models')
  const isAdvanced = side === 'advanced'
  const profiles = useCallback(() => { show('profiles') }, [])
  const more = useCallback(() => { show('advanced') }, [])
  // Opened again, it begins with the models.
  useEffect(() => { if (!isOpen) show('models') }, [isOpen])
  usePopup(root, isOpen, () => { model.close() })
  const navigate = useCallback((event: KeyboardEvent) => {
    if (!isOpen || side !== 'models' || (event.target instanceof HTMLButtonElement && event.key === 'Enter')) return
    const handled = model.pickerKey({
      key: event.key, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, alt: event.altKey,
      composing: event.nativeEvent.isComposing, repeat: event.repeat,
    })
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, [isOpen, side, model])
  return <div ref={root} className={css.segments} data-draft={snapshot.phase === 'draft'} onKeyDown={navigate}>
    {children}
    {picker && !isAdvanced && <Menu snapshot={snapshot} picker={picker} model={model} more={more} profiles={side === 'profiles'} show={profiles} />}
    {picker && isAdvanced && <Switches snapshot={snapshot} model={model} />}
  </div>
}

/**
 * Display the card's selected values separately from the path being browsed.
 * @param props - model and current snapshot.
 * @returns model segments and their open menu.
 */
export function ModelPicker({ snapshot, model }: Inputs) {
  const t = useWords()
  const { picker, chosen, canConfigure } = snapshot
  const whyLocked = lockReasonOf(snapshot, t)
  const press = useCallback(() => {
    if (picker) model.close()
    else model.toggle('model')
  }, [picker, model])
  if (!chosen || snapshot.readiness === 'loading') return <div className={css.status}
    title={snapshot.clis.map(row => row.problem).filter(Boolean).join('\n')}>
    {snapshot.readiness === 'loading' ? t('loading') : t('empty')}
  </div>
  const { cli, supplier, strengths, level } = chosen
  let supplierLabel = supplier.label
  if (supplier.isOfficial || supplier.kind === 'official') supplierLabel = t('official')
  if (supplier.kind === 'missing') supplierLabel = t('missing')
  const name = chosen.isModelLoading ? t('loading') : chosen.model?.label ?? t('model')
  const strength = strengths[level]?.label ?? ''
  const failed = snapshot.readiness === 'none' || cli.isDisabled || supplier.kind === 'missing'
    || (snapshot.error !== null && snapshot.error.kind !== 'refresh')
  return <PickerPlace snapshot={snapshot} model={model}>
    <button type="button" className={css.segment} data-model-picker="" aria-expanded={!!picker}
      aria-haspopup="menu" aria-label={[t('model'), cli.label, supplierLabel, name, strength].join(' ')}
      title={canConfigure ? [cli.label, supplierLabel].join(' · ') : whyLocked} disabled={!canConfigure} onClick={press}>
      <span data-column="cli"><CliMark cliId={cli.icon} size={markPx} /></span>
      <b data-column="model" className={css.name} data-failed={failed}>{name}</b>
      {strength && <span data-column="strength" className={css.strength}>{strength}</span>}
      <Icon name="lucide/chevron-down" size={12} />
    </button>
  </PickerPlace>
}
