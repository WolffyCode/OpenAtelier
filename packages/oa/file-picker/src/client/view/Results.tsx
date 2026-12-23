/** What the search field found, and the items with a tag: lists of what may be anywhere on the computer. */
import type { ReactNode } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { Suggestion } from '../../types.ts'
import type { PickerEntry } from '../model/entries.ts'
import { isPath, shownPath } from '../model/paths.ts'
import type { Picker, PickerState } from '../model/picker.ts'
import type { PickerRow } from '../model/rows.ts'
import { EntryIcon, EntryName, Reason, type PartProps } from './parts.tsx'
import { countText } from './words.ts'
import css from './picker.module.css'

/** One result: an item of the folder shown, or something elsewhere to go to. */
export type Result =
  | { readonly type: 'here'; readonly path: string; readonly row: PickerRow }
  | {
    readonly type: 'elsewhere'
    readonly path: string
    readonly name: string
    readonly isFolder: boolean
    readonly hits: readonly number[]
  }

/** Of the folder shown, only so many: more letters find the rest. */
const HERE_AT_MOST = 50
const ICON_PX = 16
const NO_HITS: readonly number[] = []

function elsewhere({ name, path }: Pick<PickerEntry, 'name' | 'path'>, isFolder: boolean, hits = NO_HITS): Result {
  return { type: 'elsewhere', path, name, isFolder, hits }
}

function suggestionsNow({ found, query }: PickerState): readonly Suggestion[] | undefined {
  return found?.type === 'names' && found.typed === query ? found.suggestions : undefined
}

/**
 * The results the arrow keys go through, in the order they are drawn. What was found for something typed before is none.
 * @param state - what is shown.
 * @returns the results.
 */
export function resultsOf(state: PickerState): readonly Result[] {
  const { query, tag, rows, found } = state
  if (query.trim() === '') return (tag?.items ?? []).map(item => elsewhere(item, item.isFolder))
  if (isPath(query.trim())) {
    const path = found?.type === 'path' && found.typed === query ? found.path : undefined
    return (path?.folders ?? []).map(folder => elsewhere(folder, true))
  }
  const here = rows.slice(0, HERE_AT_MOST)
  const isHere = new Set(here.map(row => row.entry.path))
  return [
    ...here.map((row): Result => ({ type: 'here', path: row.entry.path, row })),
    ...(suggestionsNow(state) ?? []).filter(({ path }) => !isHere.has(path))
      .map(suggestion => elsewhere(suggestion, true, suggestion.hits)),
  ]
}

/**
 * Whether results are drawn in place of the folder.
 * @param state - what is shown.
 * @returns true while something is searched for, or a tag is shown.
 */
export function isShowingResults({ query, tag }: PickerState): boolean {
  return query.trim() !== '' || tag !== undefined
}

/**
 * Open a result.
 * @param picker - the picker.
 * @param result - the result.
 */
export function openResult(picker: Picker, result: Result): void {
  if (result.type === 'here') picker.open(result.row)
  else if (result.isFolder) picker.enter(result.path)
  else void picker.goToPath(result.path)
}

function Hits({ name, hits }: { readonly name: string; readonly hits: readonly number[] }): ReactNode {
  const marked = new Set(hits)
  // By UTF-16 units, as the Host counts them; what is marked is never half of a character.
  return (
    <span className={css.nameText}>
      {name.split('').map((unit, index) => marked.has(index) ? <mark key={index}>{unit}</mark> : unit)}
    </span>
  )
}

function Row({ result, isActive, note, picker }: {
  readonly result: Result
  readonly isActive: boolean
  readonly note: string | undefined
  readonly picker: Picker
}): ReactNode {
  const isHere = result.type === 'here'
  const isRefused = isHere && result.row.refusal !== undefined
  const kind = !isHere && result.isFolder ? 'folder' : 'file'
  return (
    <div className={css.result} role="option" aria-selected={isActive} aria-disabled={isRefused}
      aria-label={isHere ? result.row.entry.name : result.name} data-oa-picker-item={result.path}
      onClick={() => { openResult(picker, result) }}>
      <EntryIcon entry={isHere ? result.row.entry : { name: result.name, path: result.path, kind, isLink: false }}
        isClosed={isHere && result.row.isClosed} size={ICON_PX} />
      {isHere ? <EntryName name={result.row.entry.name} hit={result.row.hit} /> : <Hits name={result.name} hits={result.hits} />}
      {isHere && <Reason reason={result.row.disabledReason} />}
      {note !== undefined && <small>{note}</small>}
    </div>
  )
}

/** Where the typed path leads, before the ways to go on from it. */
function GoTo({ picker, state, t }: PartProps): ReactNode {
  const { found, query, places } = state
  const path = found?.type === 'path' && found.typed === query ? found.path : undefined
  const isMissing = path?.leadsTo === 'nothing'
  return (
    <div className={css.result} aria-disabled={isMissing} data-oa-picker-go
      onClick={() => { if (!isMissing) void picker.goToPath(query.trim()) }}>
      <Icon name={isMissing ? 'lucide/triangle-alert' : 'lucide/folder-open'} size={ICON_PX} />
      <span className={css.nameText}>{path === undefined ? query : shownPath(path.target, places?.known.home)}</span>
      <small>{t(isMissing ? 'path.missing' : 'path.go')}</small>
    </div>
  )
}

/**
 * Draw the results.
 * @param props - the picker, and which result the arrow keys are at.
 * @returns the results under their headings.
 */
export function Results({ picker, state, t, active }: PartProps & { readonly active: number }): ReactNode {
  const { query, tag, rows, places } = state
  const results = resultsOf(state)
  const typed = query.trim()
  const isTyped = typed !== ''
  const isPathTyped = isPath(typed)
  const here = results.filter(result => result.type === 'here')
  const rowOf = (result: Result, index: number): ReactNode => (
    <Row key={result.path} result={result} isActive={index === active} picker={picker}
      note={result.type === 'here' ? undefined : shownPath(result.path, places?.known.home)} />
  )
  if (!isTyped && tag !== undefined) {
    return (
      <div className={css.results} role="listbox" aria-label={t('tag.items', { tag: tag.tag })} aria-busy={tag.status === 'loading'}>
        <h3>{t('tag.items', { tag: tag.tag })}</h3>
        {tag.status === 'failed' && <p>{t('tag.failed')}</p>}
        {tag.status === 'done' && results.length === 0 && <p>{t('tag.none')}</p>}
        {results.map(rowOf)}
        {tag.isCut && <p>{t('tag.cut', { count: countText(results.length) })}</p>}
      </div>
    )
  }
  if (isPathTyped) {
    return (
      <div className={css.results} role="listbox" aria-label={t('search.results')}>
        <h3>{t('path.goTo')}</h3>
        <GoTo picker={picker} state={state} t={t} />
        {results.length > 0 && <h3>{t('path.next')}</h3>}
        {results.map(rowOf)}
      </div>
    )
  }
  const isLooking = suggestionsNow(state) === undefined
  const isNothingElsewhere = !isLooking && results.length === here.length
  return (
    <div className={css.results} role="listbox" aria-label={t('search.results')} aria-busy={isLooking}>
      <h3>{t('search.here', { count: countText(rows.length) })}</h3>
      {here.length === 0 && <p>{t('search.nothingHere', { query: typed })}</p>}
      {here.map(rowOf)}
      <h3 data-looking={isLooking || undefined}>{t('search.elsewhere')}</h3>
      {isNothingElsewhere && <p>{t('search.nothingElsewhere')}</p>}
      {results.slice(here.length).map((result, index) => rowOf(result, here.length + index))}
    </div>
  )
}
