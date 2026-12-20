/** Model segments and the picker. Rows and navigation belong to the card's model. */
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { Column, ComposerModel, Picker, Snapshot, composerLayout } from '@openatelier/chat-composer-model'
import { Links } from './Links.tsx'
import { usePopup } from './popup.ts'
import { useWords } from './locales.ts'
import css from './Picker.module.css'
import shared from './Composer.module.css'

const columns: Column[] = ['cli', 'supplier', 'model', 'strength']
const marks = new Map<string, IconName>([['claude', 'cli/claude'], ['codex', 'cli/codex']])
const shortest = 4
const growth = 8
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

function Menu({ model, picker, single, snapshot }: {
  model: ComposerModel
  picker: Picker
  single: boolean
  snapshot: Snapshot
}) {
  const t = useWords()
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = panel.current
    const anchor = menu?.parentElement
    if (!menu || !anchor) return
    const viewport = menu.closest('[data-conversation-scroll]') ?? menu.ownerDocument.documentElement
    const rect = anchor.getBoundingClientRect()
    const bounds = viewport.getBoundingClientRect()
    const scale = rect.height / anchor.offsetHeight
    const before = (rect.top - bounds.top) / scale
    const after = (bounds.bottom - rect.bottom) / scale
    const list = menu.querySelector<HTMLElement>('[data-list]')
    if (!list) return
    const chrome = menu.offsetHeight - list.offsetHeight
    const gap = 8
    const below = before < menu.offsetHeight + gap && after > before
    menu.toggleAttribute('data-below', below)
    menu.style.setProperty('--available', String(Math.max(0, (below ? after : before) - chrome - gap)) + 'px')
    if (!menu.contains(menu.ownerDocument.activeElement)) menu.focus({ preventScroll: true })
  }, [single, picker.column, picker.hasSearch])
  return <MenuSurface role="menu" tabIndex={-1} ref={panel} className={[shared.popover, css.panel].join(' ')} data-single={single}>
    {single && picker.trail.length > 0 && <button type="button" className={css.back} onClick={() => { model.back() }}>
      <Icon name="lucide/chevron-left" size={14} />{picker.trail.join(' / ')}
    </button>}
    <div className={css.grid}>
      {(single ? [picker.column] : columns).map(column => <div key={column} data-active={picker.column === column}>
        <div className={css.title}>{t(column)}</div>
        {column === 'model' && picker.hasSearch && <input className={css.search} value={picker.query} placeholder={t('searchModel')}
          onChange={(event) => { model.search(event.target.value) }} />}
        <div className={css.list} data-list={column}>
          {picker.rows[column].map((row, index) => <button key={row.id} type="button" role="menuitemradio" tabIndex={-1}
            className={css.row} aria-current={row.isSelected} aria-checked={row.isSelected} disabled={row.isDisabled}
            title={row.problem ?? row.detail ?? row.label} data-two={column === 'supplier'} data-warning={row.isWarning}
            onMouseDown={(event) => { event.preventDefault() }} onClick={() => { model.pick(column, row.id, single) }}>
            {column === 'cli' && <Mark icon={row.icon} />}
            <span className={css.lines}>
              <span>{row.official ? t('official') : row.label}</span>
              {column === 'supplier' && row.detail && <span className={css.detail}>{row.official && !row.problem ? t('ownLogin') : row.detail}</span>}
            </span>
            {row.isInUse && <Icon name="lucide/check" size={14} className={css.check} />}
            {row.isDisabled && <span className={css.tag}>{t('disabled')}</span>}
            {!row.isDisabled && row.isDefault && <span className={css.tag}>{t('defaultItem')}</span>}
            {column === 'strength' && <Bars level={index} count={picker.rows.strength.length} />}
          </button>)}
        </div>
      </div>)}
      <Links selection={picker} />
    </div>
    <div className={css.footer}><Icon name="lucide/zap" size={14} />{t(picker.applies === 'draft' ? 'before' : picker.applies)}
      {snapshot.canRefresh && picker.rows.cli.some(row => row.isDisabled) &&
        <button type="button" disabled={snapshot.isRefreshing} onClick={() => { void model.refresh() }}>
          <Icon name="lucide/rotate-ccw" size={13} />{t('refresh')}
        </button>}
    </div>
  </MenuSurface>
}

/**
 * Display the card's selected values separately from the path being browsed.
 * @param props - model, snapshot and the layout for the measured input.
 * @returns model segments and their open menu.
 */
export function Segments({ snapshot, model, layout }: Inputs) {
  const t = useWords()
  const { picker, chosen, canConfigure, isRefreshing, canRefresh } = snapshot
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
      aria-label={t(column) + ' ' + title} title={canConfigure ? title : t('locked')}
      disabled={!canConfigure} onClick={() => { model.toggle(column) }}>{content}</button>
  }
  if (!chosen || snapshot.readiness !== 'ready') return <div className={css.status}
    title={snapshot.clis.map(row => row.problem).filter(Boolean).join('\n')}>
    {snapshot.readiness === 'loading' ? t('loading') : t('empty')}
    {canRefresh && <button type="button" disabled={isRefreshing} onClick={() => { void model.refresh() }}>{t('refresh')}</button>}
  </div>
  const { cli, supplier, strengths, level } = chosen
  let supplierLabel = supplier.label
  if (supplier.kind === 'official') supplierLabel = t('official')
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
