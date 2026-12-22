/** Model segments and the picker. Rows and navigation belong to the card's model. */
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { Column, ComposerModel, Picker, Row, Snapshot, composerLayout } from '@openatelier/chat-composer-model'
import { Links } from './Links.tsx'
import { usePopup } from './popup.ts'
import { useWords } from './locales.ts'
import css from './Picker.module.css'
import shared from './Composer.module.css'

const columns: Column[] = ['cli', 'supplier', 'model', 'strength']
const marks = new Map<string, IconName>([['claude', 'cli/claude'], ['codex', 'cli/codex']])
const shortest = 4
const growth = 8
/** Heights of a column's search box and rows, and the space kept around the menu, in unscaled pixels. */
const tallestChoices = 188
const shortestChoices = 120
const gap = 8
type Inputs = { snapshot: Snapshot; model: ComposerModel; layout: ReturnType<typeof composerLayout> }

function Mark({ icon }: { icon: string | undefined }) {
  return <Icon name={marks.get(icon ?? '') ?? 'lucide/bot'} size={15} />
}

function Bars({ count, level }: { count: number; level: number }) {
  const step = growth / Math.max(1, count - 1)
  return <span className={css.bars} aria-hidden="true">
    {Array.from({ length: count }, (_, index) => <i key={index} data-lit={index <= level} style={{ height: shortest + step * index }} />)}
  </span>
}

/** What a row is called: an agent's own connection has no name of its own. */
function namesOf({ official, label, detail, problem }: Row, t: ReturnType<typeof useWords>): { name: string; detail: string | undefined } {
  if (official !== true) return { name: label, detail: problem ?? detail }
  return { name: t('official'), detail: problem ?? t('ownLogin') }
}

function Menu({ model, picker, single, snapshot }: {
  model: ComposerModel
  picker: Picker
  single: boolean
  snapshot: Snapshot
}) {
  const t = useWords()
  const panel = useRef<HTMLDivElement>(null)
  const supplier = picker.rows.supplier.find(row => row.isSelected)
  useLayoutEffect(() => {
    const menu = panel.current
    const choices = menu?.querySelector<HTMLElement>('[data-choices]')
    const anchor = menu?.offsetParent
    if (!menu || !choices || !(anchor instanceof HTMLElement)) return
    const viewport = menu.closest('[data-conversation-scroll]') ?? menu.ownerDocument.documentElement
    const rect = anchor.getBoundingClientRect()
    const bounds = viewport.getBoundingClientRect()
    const scale = rect.height / anchor.offsetHeight
    const room = bounds.height / scale - 2 * gap
    const chromeOf = () => menu.offsetHeight - choices.offsetHeight
    menu.toggleAttribute('data-tight', false)
    menu.toggleAttribute('data-tight', room - chromeOf() < shortestChoices)
    const chrome = chromeOf()
    const before = (rect.top - bounds.top) / scale
    const after = (bounds.bottom - rect.bottom) / scale
    const below = before < chrome + tallestChoices + gap && after > before
    const beside = Math.max(shortestChoices, (below ? after : before) - gap - chrome)
    const height = Math.min(tallestChoices, beside, Math.max(0, room - chrome))
    // With too little room beside the toolbar the menu covers it: rows that cannot be reached are no choice.
    const wanted = below ? room + 2 * gap - after : before - chrome - height
    const top = Math.max(gap, Math.min(wanted, gap + room - chrome - height))
    menu.toggleAttribute('data-below', below)
    menu.style.setProperty('--choices', String(height) + 'px')
    menu.style.setProperty('--shift', String(top - wanted) + 'px')
    if (!menu.contains(menu.ownerDocument.activeElement)) menu.focus({ preventScroll: true })
  }, [single, picker.column, picker.hasSearch, picker.applies])
  return <MenuSurface role="menu" tabIndex={-1} ref={panel} className={[shared.popover, css.panel].join(' ')} data-single={single}>
    {single && picker.trail.length > 0 && <button type="button" className={css.back} onClick={() => { model.back() }}>
      <Icon name="lucide/chevron-left" size={14} />{picker.trail.map(row => namesOf(row, t).name).join(' / ')}
    </button>}
    <div className={css.grid}>
      {(single ? [picker.column] : columns).map(column => <div key={column} data-active={picker.column === column}>
        <div className={css.title}>{t(column)}</div>
        <div className={css.choices} data-choices="">
          {column === 'model' && picker.hasSearch && <input className={css.search} value={picker.query} placeholder={t('searchModel')}
            onChange={(event) => { model.search(event.target.value) }} />}
          <div className={css.list} data-list={column}>
            {picker.rows[column].map((row, index) => {
              const { name, detail } = namesOf(row, t)
              return <button key={row.id} type="button" role="menuitemradio" tabIndex={-1}
                className={css.row} aria-current={row.isSelected} aria-checked={row.isSelected} disabled={row.isDisabled}
                title={detail ?? name} data-two={column === 'supplier'} data-warning={row.isWarning}
                onMouseDown={(event) => { event.preventDefault() }} onClick={() => { model.pick(column, row.id, single) }}>
                {column === 'cli' && <Mark icon={row.icon} />}
                <span className={css.lines}>
                  <span>{name}</span>
                  {column === 'supplier' && detail && <span className={css.detail}>{detail}</span>}
                </span>
                {row.isInUse && <Icon name="lucide/check" size={14} className={css.check} />}
                {row.isDisabled && <span className={css.tag}>{t('disabled')}</span>}
                {!row.isDisabled && row.isDefault && <span className={css.tag}>{t('defaultItem')}</span>}
                {column === 'strength' && <Bars level={index} count={picker.rows.strength.length} />}
              </button>
            })}
          </div>
        </div>
      </div>)}
      <Links selection={picker} />
    </div>
    <footer className={css.footer} data-caution={picker.applies === 'otherSupplier'}>
      <Icon name={picker.applies === 'otherSupplier' ? 'lucide/shield-alert' : 'lucide/zap'} size={14} />
      <span>{t(picker.applies === 'draft' ? 'before' : picker.applies, { name: supplier === undefined ? '' : namesOf(supplier, t).name })}</span>
      {snapshot.canRefresh && [...picker.rows.cli, ...picker.rows.supplier].some(row => row.isDisabled || row.isWarning) &&
        <button type="button" disabled={snapshot.isRefreshing} onClick={() => { void model.refresh() }}>
          <Icon name="lucide/rotate-ccw" size={13} />{t('refresh')}
        </button>}
    </footer>
  </MenuSurface>
}

/**
 * Display the card's selected values separately from the path being browsed.
 * @param props - model, snapshot and the layout for the measured input.
 * @returns model segments and their open menu.
 */
export function Segments({ snapshot, model, layout }: Inputs) {
  const t = useWords()
  const { picker, chosen, canConfigure } = snapshot
  const whyLocked = t(snapshot.isChangingDirectory ? 'changingDirectory' : 'locked')
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, picker !== null, () => { model.close() })
  function navigate(event: KeyboardEvent) {
    if (!picker) return
    const handled = model.pickerKey({
      key: event.key, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, alt: event.altKey,
      composing: event.nativeEvent.isComposing, repeat: event.repeat,
    }, event.target instanceof HTMLInputElement)
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  function segment(column: Column, title: string, content: ReactNode) {
    return <button type="button" className={css.segment} data-column={column} aria-expanded={picker?.column === column}
      aria-label={t(column) + ' ' + title} title={canConfigure ? title : whyLocked}
      disabled={!canConfigure} onClick={() => { model.toggle(column) }}>{content}</button>
  }
  if (!chosen || snapshot.readiness !== 'ready') return <div className={css.status}
    title={snapshot.clis.map(row => row.problem).filter(Boolean).join('\n')}>
    {snapshot.readiness === 'loading' ? t('loading') : t('empty')}
  </div>
  const { cli, supplier, strengths, level } = chosen
  let supplierLabel = supplier.label
  if (supplier.isOfficial || supplier.kind === 'official') supplierLabel = t('official')
  if (supplier.kind === 'missing') supplierLabel = t('missing')
  const name = chosen.isModelLoading ? t('loading') : chosen.model?.label ?? t('model')
  const strength = strengths[level]?.label ?? ''
  return <div ref={root} className={css.segments} data-open={!!picker} data-staged={!!snapshot.staged} onKeyDown={navigate}>
    {segment('cli', cli.problem ?? cli.label, <><Mark icon={cli.icon} />{layout.showCliName && <span>{cli.label}</span>}</>)}
    {layout.showSupplier && segment('supplier', supplier.problem ?? supplierLabel, <span data-kind={supplier.kind}>{supplierLabel}</span>)}
    {segment('model', name, <span data-loading={chosen.isModelLoading}>{name}</span>)}
    {layout.strength !== 'hidden' && segment('strength', strength, <>
      <Bars count={strengths.length} level={level} />{layout.strength === 'full' && strength}
    </>)}
    {picker && <Menu snapshot={snapshot} picker={picker} model={model} single={layout.isSingle} />}
  </div>
}
