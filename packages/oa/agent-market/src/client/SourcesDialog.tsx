/** Where things are fetched from: the sources in the user's order, and the form that adds or changes one. */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type SyntheticEvent } from 'react'
import { SettingsButton, SettingsDialog, SettingsItemSwitch, SettingsSpinner, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { pluginColorStyle, PluginTile } from '@openatelier/ui-brand/client/plugin-icons'
import { MARKET_KINDS, type MarketKind, type SourceResult } from '../types.ts'
import { ADDRESS_EXAMPLE, Field, FieldFrame, useHandler } from './fields.tsx'
import type { ShownSource } from './market-model.ts'
import type { PartProps } from './part-props.ts'
import css from './AgentMarket.module.css'

const FORM_ICON = { glyph: 'lucide/globe', color: 'sky' } as const
const FORM_TILE = 40
const KIND_ICONS: Readonly<Record<MarketKind, IconName>> = { skill: 'lucide/file-text', mcp: 'lucide/plug', plugin: 'lucide/puzzle' }

type Parts = Pick<PartProps, 'view' | 'model' | 't'>

function withoutProtocol(url: string): string {
  return url.replace(/^https?:\/\//u, '')
}

/** A row that is being dragged: where it was taken hold of, and how far it is from its place now. */
interface Dragging {
  readonly id: string
  readonly grabbedAt: number
  readonly offset: number
}

/** Moves one of a list to another place. */
function moved(ids: readonly string[], id: string, to: number): readonly string[] {
  const others = ids.filter(other => other !== id)
  return [...others.slice(0, to), id, ...others.slice(to)]
}

/** Dragging rows by their handles; the others make room, and the order is kept when the row is let go. */
function useOrdering(sources: readonly ShownSource[], keep: (ids: readonly string[]) => void) {
  const list = useRef<HTMLUListElement>(null)
  const [dragging, setDragging] = useState<Dragging>()
  const [order, setOrder] = useState<readonly string[]>()
  const ids = order ?? sources.map(({ id }) => id)
  const begin = (id: string, event: PointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return
    const row = event.currentTarget.closest('li')
    if (row === null) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus()
    setOrder(ids)
    setDragging({ id, grabbedAt: event.clientY - row.getBoundingClientRect().top, offset: 0 })
  }
  const move = (event: PointerEvent): void => {
    if (dragging === undefined || list.current === null) return
    const rows = [...list.current.children].map(row => row as HTMLElement)
    const top = event.clientY - dragging.grabbedAt - list.current.getBoundingClientRect().top + list.current.scrollTop
    const height = rows[ids.indexOf(dragging.id)]?.offsetHeight ?? 0
    // The places of the rows as they lie, whatever the dragged one is moved by.
    const others = rows.filter((_row, index) => ids[index] !== dragging.id)
    let place = 0
    let above = 0
    for (const row of others) {
      if (top < above + row.offsetHeight / 2) break
      above += row.offsetHeight
      place += 1
    }
    const next = moved(ids, dragging.id, place)
    const lowest = rows.reduce((sum, row) => sum + row.offsetHeight, 0) - height
    setOrder(next)
    setDragging({ ...dragging, offset: Math.min(lowest + 6, Math.max(-6, top)) - above })
  }
  const end = (): void => {
    if (dragging === undefined) return
    setDragging(undefined)
    setOrder(undefined)
    if (ids.some((id, index) => sources[index]?.id !== id)) keep(ids)
  }
  const step = (id: string, event: KeyboardEvent): void => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const to = ids.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1)
    if (to >= 0 && to < ids.length) keep(moved(ids, id, to))
  }
  const rows = ids.flatMap(id => sources.find(source => source.id === id) ?? [])
  return { list, rows, dragging, begin, move, end, step }
}

function SourceRow({ source, dragging, handle, edit, model, t }: Pick<Parts, 'model' | 't'> & {
  readonly source: ShownSource
  readonly dragging: Dragging | undefined
  readonly handle: Pick<ReturnType<typeof useOrdering>, 'begin' | 'move' | 'end' | 'step'>
  readonly edit: (source: ShownSource) => void
}) {
  const { id, name, url, kinds, isOn, count, failure } = source
  const isDragged = dragging?.id === id
  return <li data-dragged={isDragged ? '' : undefined} data-off={isOn ? undefined : ''} data-oa-market-source={id}
    style={isDragged ? { transform: `translateY(${String(dragging.offset)}px)` } : undefined}>
    <button type="button" className={css.grip} aria-label={t('source.move', { name })} title={t('source.move.about')}
      onPointerDown={(event) => { handle.begin(id, event) }} onPointerMove={handle.move}
      onPointerUp={handle.end} onPointerCancel={handle.end}
      onKeyDown={(event) => { handle.step(id, event) }}><Icon name="lucide/grip-vertical" size={18} /></button>
    <div>
      <p><b title={name}>{name}</b>{MARKET_KINDS.filter(kind => kinds.includes(kind)).map(kind => <em key={kind}>{t(`kind.${kind}`)}</em>)}</p>
      <code title={url}>{withoutProtocol(url)}</code>
    </div>
    {failure !== undefined && isOn && <small data-tone="bad">{t('source.away')}</small>}
    {(failure === undefined || !isOn) && count !== undefined && <small>{t('count', { count })}</small>}
    <button type="button" onClick={() => { edit(source) }} aria-label={t('source.edit.one', { name })}>{t('source.edit')}</button>
    <button type="button" onClick={() => { model.removeSource(id) }} aria-label={t('source.remove.one', { name })}>{t('source.remove')}</button>
    <SettingsItemSwitch label={name} isOn={isOn} id={id} turn={model.turnSource} />
  </li>
}

function SourceList({ view, model, t, edit }: Parts & { readonly edit: (source: ShownSource | 'new') => void }) {
  const { sources, removedSources } = view
  const addNew = useHandler((): void => { edit('new') })
  const { list, rows, dragging, ...handle } = useOrdering(sources, model.orderSources)
  return <>
    <header className={css.head}><div><h3>{t('sources')}</h3><p>{t('sources.about')}</p></div></header>
    <div className={css.body}>
      <ul ref={list} className={css.sources} data-dragging={dragging === undefined ? undefined : ''}>
        {rows.map(source => (
          <SourceRow key={source.id} source={source} dragging={dragging} handle={handle} edit={edit} model={model} t={t} />
        ))}
      </ul>
      {sources.length === 0 && <p className={css.lead}>{t('sources.none')}</p>}
      {removedSources.length > 0 && <p className={css.removed}>{t('sources.restore')}
        {removedSources.map(({ id, name }) => <button key={id} type="button" onClick={() => { model.restoreSource(id) }}>{name}</button>)}</p>}
    </div>
    <footer className={css.foot}>
      <div className={css.start}><SettingsButton isSoft icon="lucide/plus" onClick={addNew}>{t('source.add')}</SettingsButton></div>
      <SettingsButton onClick={model.close}>{t('done')}</SettingsButton>
    </footer>
  </>
}

type Problem = 'noAddress' | 'badAddress' | 'known' | 'noKinds' | 'unanswered' | Extract<SourceResult, { kind: 'unreadable' | 'lacks' }>

/** @param problem - what is wrong. @param t - the copy. @returns the words, and whether they are about the address. */
function problemWords(problem: Problem, t: PartProps['t']): { readonly text: string; readonly isOfAddress: boolean } {
  if (typeof problem === 'string') return { text: t(`source.${problem}`), isOfAddress: problem !== 'noKinds' }
  if (problem.kind === 'unreadable') {
    const isNoSource = problem.failure === 'unusable' || problem.failure === 'not-found' || problem.failure === 'unknown'
    return { text: isNoSource ? t('source.unreadable') : t(`failure.${problem.failure}`), isOfAddress: true }
  }
  const wordsOf = (kinds: readonly MarketKind[]): string => kinds.map(kind => t(`kind.${kind}`)).join(t('separator'))
  return { text: t('source.lacks', { missing: wordsOf(problem.missing), found: wordsOf(problem.found) }), isOfAddress: false }
}

function SourceForm({ source, model, t, back }: Pick<Parts, 'model' | 't'> & { readonly source: ShownSource | undefined; readonly back: () => void }) {
  const original = source?.originalUrl
  const [url, setUrl] = useState(source?.url ?? '')
  const [name, setName] = useState(source?.name ?? '')
  const [kinds, setKinds] = useState<readonly MarketKind[]>(source?.kinds ?? [])
  const [problem, setProblem] = useState<Problem>()
  const [reading, setReading] = useState<AbortController>()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { field.current?.focus() }, [])
  useEffect(() => () => { reading?.abort() }, [reading])
  const read = async (): Promise<void> => {
    if (reading !== undefined) return
    if (url.trim() === '' || kinds.length === 0) {
      setProblem(url.trim() === '' ? 'noAddress' : 'noKinds')
      return
    }
    const asking = new AbortController()
    setProblem(undefined)
    setReading(asking)
    // The application's own name of a source follows the interface language as long as nobody writes another.
    const written = source !== undefined && name.trim() === source.name && source.originalUrl !== undefined ? '' : name
    const result = await model.saveSource({ url, kinds, name: written, ...source === undefined ? {} : { id: source.id } }, asking.signal)
    if (asking.signal.aborted) return
    setReading(undefined)
    if (result?.kind === 'saved') back()
    else if (result === undefined) setProblem('unanswered')
    else if (result.kind === 'bad-address') setProblem('badAddress')
    else setProblem(result.kind === 'known' ? 'known' : result)
  }
  const submit = useHandler((event: SyntheticEvent): void => {
    event.preventDefault()
    void read()
  })
  const writeUrl = useHandler((text: string): void => {
    setUrl(text)
    setProblem(undefined)
  })
  const restore = useHandler((): void => { setUrl(original ?? url) })
  const turn = (kind: MarketKind): void => {
    setProblem(undefined)
    setKinds(before => MARKET_KINDS.filter(other => (other === kind ? !before.includes(kind) : before.includes(other))))
  }
  const words = problem === undefined ? undefined : problemWords(problem, t)
  const title = t(source === undefined ? 'source.add' : 'source.change')
  const doIt = source === undefined ? 'add' : 'save'
  return <>
    <header className={css.head}><PluginTile icon={FORM_ICON} size={FORM_TILE} /><div><h3>{title}</h3><p>{source?.name ?? t('source.add.about')}</p></div></header>
    <form className={css.form} onSubmit={submit} data-oa-market-source-form="">
      <Field ref={field} label={t('source.address')} placeholder={ADDRESS_EXAMPLE} isCode value={url} disabled={reading !== undefined}
        error={words?.isOfAddress === true ? words.text : undefined} onWrite={writeUrl} />
      {words?.isOfAddress !== true && <p className={css.hint}>{t('source.address.about')}
        {original !== undefined && url !== original && <SettingsTextButton onClick={restore}>{t('source.address.restore')}</SettingsTextButton>}</p>}
      <FieldFrame label={t('source.kinds')} note={t('source.kinds.about')} error={words?.isOfAddress === false ? words.text : undefined}>
        <div className={css.kinds}>
          {MARKET_KINDS.map(kind => <button key={kind} type="button" role="checkbox" aria-checked={kinds.includes(kind)} disabled={reading !== undefined}
            onClick={() => { turn(kind) }}>
            <Icon name={KIND_ICONS[kind]} size={20} /><b>{t(`kind.${kind}`)}</b><small>{t(`kind.${kind}.about`)}</small>
            <i aria-hidden="true">{kinds.includes(kind) && <Icon name="lucide/check" size={12} />}</i>
          </button>)}
        </div>
      </FieldFrame>
      <Field label={t('source.name')} note={t('optional')} placeholder={t('source.name.about')} value={name} disabled={reading !== undefined} onWrite={setName} />
      <button type="submit" hidden />
    </form>
    <footer className={css.foot}>
      <SettingsButton onClick={back}>{t('cancel')}</SettingsButton>
      <SettingsButton isPrimary disabled={reading !== undefined} onClick={submit}>
        {reading === undefined ? t(doIt) : <><SettingsSpinner />{t('source.reading')}</>}</SettingsButton>
    </footer>
  </>
}

/**
 * Draw the sources, or the form of one; leaving the form leads back to them.
 * @param props - the view, the model and the copy.
 * @returns the box over the settings.
 */
export function SourcesDialog({ view, model, t }: Parts) {
  const [editing, setEditing] = useState<ShownSource | 'new'>()
  const back = useCallback((): void => { setEditing(undefined) }, [])
  const isEditing = editing !== undefined
  const source = editing === 'new' ? undefined : editing
  return <SettingsDialog label={t('sources')} className={css.box} style={pluginColorStyle({ color: isEditing ? 'sky' : 'graphite' })}
    closeLabel={t('close')} onClose={isEditing ? back : model.close}>
    {isEditing
      ? <SourceForm source={source} model={model} t={t} back={back} />
      : <SourceList view={view} model={model} t={t} edit={setEditing} />}
  </SettingsDialog>
}
