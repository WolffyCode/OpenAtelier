/** The table of a provider's models: every cell is changed where it stands. @module */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { DEEPSEEK_OWN, tokensOf } from '../rules.ts'
import type { ProviderIssue } from '../types.ts'
import { hasCliModels, type ModelRow, type ProviderForm, withDefaultStrength, withStrength } from './form.ts'
import { Strengths } from './standing.tsx'
import { ModelMenu } from './ModelMenu.tsx'
import type { ModelsModel } from './models-model.ts'
import type { Words } from './part-props.ts'
import { ORDER_ID, type OrderHandle, useOrdering } from './use-ordering.ts'
import css from './Models.module.css'

/** A level of Codex that does more than think harder. */
const DELEGATING = 'ultra'
const EXAMPLES = { claude: 'glm-5.4', codex: 'gpt-6-astra', deepseek: 'glm-5.4' } as const

const NONE_WORDS = {
  own: 'models.none.about', address: 'models.none.about', command: 'models.none.about.command', organization: 'models.none.about.organization',
} as const

interface TableProps {
  readonly form: ProviderForm
  /** The models the CLI has itself, by their ids. */
  readonly reported: readonly string[]
  readonly model: ModelsModel
  readonly t: Words
}

interface RowProps extends TableProps {
  readonly row: ModelRow
  readonly isDefault: boolean
  /** What is wrong with the row, in the order of its cells. */
  readonly issues: readonly ProviderIssue[]
  readonly handle: OrderHandle
  readonly isDragged: boolean
}

function LevelMenu({ row, form, model, t, onClose }: Omit<TableProps, 'onClose'> & { readonly row: ModelRow; readonly onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const isSet = form.providerId === DEEPSEEK_OWN
  const { rows } = form.draft
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' })
    box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    const closeOutside = (event: globalThis.PointerEvent): void => {
      const isInside = event.target instanceof Element && event.target.closest('[data-levels]') === box.current?.parentElement
      if (!isInside) onClose()
    }
    window.addEventListener('pointerdown', closeOutside, true)
    return () => { window.removeEventListener('pointerdown', closeOutside, true) }
  }, [onClose])
  const change = (next: ModelRow): void => { model.fill({ rows: rows.map(other => (other.key === row.key ? next : other)) }) }
  const addOwn = (event: KeyboardEvent<HTMLInputElement>): void => {
    const level = event.currentTarget.value.trim()
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (level === '' || row.strengths.includes(level)) return
    event.currentTarget.value = ''
    change(withStrength(row, level))
  }
  return <div ref={box} className={css.levels} role="group" aria-label={t('levels.of', { name: row.name || row.id })}>
    <small>{t(isSet ? 'levels.set' : 'levels.pick')}</small>
    {row.offered.map((level) => {
      const isOffered = row.strengths.includes(level)
      const isFirst = row.defaultStrength === level
      return <div key={level}>
        {isSet ? <span>{level}</span> : <button type="button" role="checkbox" aria-checked={isOffered} onClick={() => { change(withStrength(row, level)) }}>
          <i><Icon name="lucide/check" size={11} /></i>{level}{level === DELEGATING && <small>{t('levels.delegates')}</small>}
        </button>}
        {isOffered && <button type="button" className={css.levelFirst} aria-pressed={isFirst} onClick={() => { model.fill({ rows: withDefaultStrength(form, row.key, level) }) }}>
          {t(isFirst ? 'levels.first' : 'levels.setFirst')}
        </button>}
      </div>
    })}
    {row.offered.length === 0 && <p>{t('levels.none')}</p>}
    {form.kind === 'codex' && !row.isReported && <label><Icon name="lucide/plus" size={13} /><input aria-label={t('levels.add')} placeholder={t('levels.add')} spellCheck={false} onKeyDown={addOwn} /></label>}
  </div>
}

function Row({ row, form, reported, model, t, isDefault, issues, handle, isDragged }: RowProps) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const { rows, way } = form.draft
  const name = row.name || row.id || t('model.new')
  const isBad = (field: ProviderIssue['field']): boolean => issues.some(issue => issue.field === field)
  const patch = (change: Partial<ModelRow>): void => {
    model.fill({ rows: rows.map(other => (other.key === row.key ? { ...other, ...change } : other)) })
  }
  const { key: rowKey } = row
  const { listing } = form
  // Another account of the CLI's own service has the models the CLI knows; an address is asked for its own.
  const asked = listing === undefined || listing === 'asking' ? [] : listing.ids
  const listed = hasCliModels(form.draft) ? reported : asked
  const taken = new Set(rows.flatMap(other => (other.key === rowKey ? [] : [other.id])))
  const pickModel = useCallback((id: string): void => { model.pickModel(rowKey, id) }, [model, rowKey])
  const remove = useCallback((): void => { model.fill({ rows: rows.filter(other => other.key !== rowKey) }) }, [model, rows, rowKey])
  const { strengths, defaultStrength } = row
  const levels = { strengths, ...defaultStrength === undefined ? {} : { defaultStrength } }
  // What was typed as 272k is shown as the number it stands for.
  const spellOut = (): void => {
    const count = tokensOf(row.window)
    if (count !== undefined && !Number.isNaN(count) && String(count) !== row.window) patch({ window: String(count) })
  }
  const badge = isDefault && <b className={css.badge}>{t('default')}</b>
  const [issue] = issues
  return <li className={css.modelRow} {...{ [ORDER_ID]: String(row.key) }} data-off={row.isOn ? undefined : ''} data-dragged={isDragged ? '' : undefined}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || !isOpen) return
      event.preventDefault()
      event.stopPropagation()
      close()
    }}>
    <span className={css.dots} role="button" tabIndex={0} aria-label={t('order', { name })} title={t('model.order')} {...handle}><Icon name="lucide/grip-vertical" size={14} /></span>
    {way === 'own' && <button type="button" role="checkbox" className={css.check} aria-checked={row.isOn} aria-label={t('model.listed', { name })} onClick={() => { model.turnModel(rowKey) }}><Icon name="lucide/check" size={12} /></button>}
    {row.isReported && <>
      <span className={css.told}><b title={name}>{name}</b>{badge}</span>
      <code title={row.id}>{row.id}</code>
    </>}
    {!row.isReported && <>
      <span className={css.cell}>
        <input type="text" aria-label={t('model.name')} placeholder={t('model.name.same')} value={row.name} spellCheck={false} autoComplete="off" onChange={(event) => { patch({ name: event.target.value }) }} />{badge}
      </span>
      <span className={css.cell} data-bad={isBad('model-id') ? '' : undefined} data-menu={listed.length === 0 ? undefined : ''}>
        <input type="text" data-code="" aria-label={t('model.id')} aria-invalid={isBad('model-id')} placeholder={t('example', { text: EXAMPLES[form.kind] })} value={row.id} spellCheck={false} autoComplete="off"
          onChange={(event) => { patch({ id: event.target.value }) }} />
        {listed.length > 0 && <ModelMenu label={t('listing.pick', { name })} ids={listed} picked={row.id} taken={taken} onPick={pickModel} t={t} />}
      </span>
    </>}
    {way !== 'own' && <span className={css.cell} data-bad={isBad('context') ? '' : undefined}>
      <input type="text" data-code="" inputMode="numeric" aria-label={t('model.window')} aria-invalid={isBad('context')} placeholder={t('model.window.auto')} value={row.window} spellCheck={false} autoComplete="off"
        onChange={(event) => { patch({ window: event.target.value }) }} onBlur={spellOut} />
    </span>}
    <span className={css.levelCell} data-levels="">
      <button type="button" aria-haspopup="true" aria-expanded={isOpen} aria-label={t('levels.of', { name })} onClick={() => { setOpen(!isOpen) }}>
        {strengths.length === 0 ? <span data-none="">{t('model.noLevels')}</span> : <Strengths kind={form.kind} model={levels} />}
        <Icon name="lucide/chevron-down" size={14} />
      </button>
      {isOpen && <LevelMenu row={row} form={form} reported={reported} model={model} t={t} onClose={close} />}
    </span>
    {row.isReported ? <span /> : <span className={css.remove}>
      <SettingsTextButton aria-label={t('remove.one', { name })} onClick={remove}>{t('remove')}</SettingsTextButton>
    </span>}
    {issue !== undefined && <p role="alert">{t(`issue.${issue.field}.${issue.fault}` as 'issue.model-id.missing')}</p>}
  </li>
}

/**
 * Draw the table.
 * @param props - the form and the model that takes the changes.
 * @returns the table, or what is said while there is no model.
 */
export function ModelTable({ form, reported, model, t }: TableProps) {
  const { rows, way } = form.draft
  const list = useRef<HTMLUListElement>(null)
  const keep = useCallback((keys: readonly string[]): void => {
    model.fill({ rows: keys.flatMap(key => rows.find(row => String(row.key) === key) ?? []) })
  }, [model, rows])
  const { ids, draggedId, handle } = useOrdering(list, rows.map(({ key }) => String(key)), keep)
  if (rows.length === 0) return <div className={css.noModels}><b>{t('models.none')}</b><p>{t(NONE_WORDS[way])}</p></div>
  const shown = ids.flatMap(id => rows.find(row => String(row.key) === id) ?? [])
  const firstKey = shown.find(({ isOn, id }) => isOn && id !== '')?.key
  return <div className={css.table} data-way={way}>
    <div className={css.tableHead} aria-hidden="true">
      <span />{way === 'own' && <span />}<span>{t('model.name')}</span><span>{t('model.id')}</span>{way !== 'own' && <span>{t('model.window')}</span>}<span>{t('model.levels')}</span><span />
    </div>
    <ul ref={list}>
      {shown.map(row => <Row reported={reported} key={row.key} row={row} form={form} model={model} t={t} isDefault={row.key === firstKey}
        handle={handle(String(row.key))} isDragged={draggedId === String(row.key)}
        issues={form.issues.filter(({ field, index }) => index !== undefined && field !== 'variables' && rows.filter(({ isOn }) => isOn)[index]?.key === row.key)} />)}
    </ul>
  </div>
}
