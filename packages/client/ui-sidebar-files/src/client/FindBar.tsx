/**
 * The search bar of a tree that finds by name: the text, how much it found, and what is not searched. The keyboard stays in
 * the field, and the arrows move the selection below it.
 */
import { useId, useState, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular, IconEllipsisOutlineRegular, IconSearchOutlineRegular, StateDot, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { rulePathsIn } from '@deepseek-ai/dsh-api-workspace-files/excluded-paths'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TreeHandle } from './FileTree.tsx'
import type {} from './locales.ts'
import type { FilesSearchResult } from './store.ts'
import css from './FindBar.module.css'

/** How a tree finds, as its owner chose. */
export interface TreeFinding {
  /** Names left out along with what the ignore files say, until the reader has those searched too. Keep it stable between renders. */
  readonly ignored: readonly string[]
}

/** What to say of what a search found so far. */
function countOf(result: FilesSearchResult, t: TranslateNS<'sidebarFiles'>): string {
  if (result.kind === 'failed') return t('find.failed')
  const { count, total, truncated, searchedFirst } = result
  const written = (value: number): string => value.toLocaleString('en-US')
  const found = (): string => {
    if (count === 0) return t('find.none')
    return truncated ? t('find.cut', { count: written(count), total: written(total) }) : t('search.results', { count: written(count) })
  }
  return searchedFirst === undefined ? found() : `${found()} · ${t('search.searchedFirst', { count: written(searchedFirst) })}`
}

/** A cogwheel with a minus, as editors draw leaving out what the ignore files say. */
function IgnoreFilesIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12.5 19.9 11.9 21h-2l-.7-2.2-1.7-.7-2 1-1.5-1.4 1-2-.7-1.7L2 13.3v-2l2.3-.7.7-1.7-1-2 1.4-1.5 2 1 1.8-.7.7-2.2h2l.7 2.2 1.7.7 2-1 1.5 1.4-1 2 .7 1.7 2 .6" />
      <circle cx="10.9" cy="12.3" r="2.7" />
      <circle cx="18" cy="17.8" r="4.8" fill="currentColor" stroke="none" />
      <path className={css.minus} d="M15.7 17.8h4.6" strokeWidth={1.9} />
    </svg>
  )
}

/**
 * Draw the bar.
 * @param props - the text, what came of it, what is left out, and what its keys and buttons do.
 * @returns the field, and below it how much was found, with what is left out once that is asked for.
 */
export function FindBar({
  query, result, isPending, excluded, isIgnoring, inputRef, tree, onQuery, onClear, onExcluded, onIgnoring, onOpen, onLeave, t,
}: {
  readonly query: string
  readonly result: FilesSearchResult | undefined
  readonly isPending: boolean
  /** What the reader wrote not to be searched. */
  readonly excluded: string
  /** What the ignore files say is not searched. */
  readonly isIgnoring: boolean
  readonly inputRef: Ref<HTMLInputElement>
  readonly tree: RefObject<TreeHandle | null>
  readonly onQuery: (text: string) => void
  readonly onClear: () => void
  readonly onExcluded: (text: string) => void
  readonly onIgnoring: (isIgnoring: boolean) => void
  /** Open the selected entry. */
  readonly onOpen: () => void
  readonly onLeave: () => void
  readonly t: TranslateNS<'sidebarFiles'>
}): ReactNode {
  const [isExcluding, setExcluding] = useState(false)
  const label = useId()
  const isNarrowed = !isIgnoring || rulePathsIn(excluded).length > 0
  const keysOf = (keys: Readonly<Record<string, (() => void) | undefined>>) => (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const act = keys[event.key]
    if (act === undefined) return
    act()
    event.preventDefault()
    event.stopPropagation()
  }
  const moving = { ArrowDown: () => { tree.current?.move(1) }, ArrowUp: () => { tree.current?.move(-1) }, Escape: onLeave }
  const count = (
    <span className={clsx(css.count, result?.kind === 'found' && result.truncated && css.cut, result?.kind === 'failed' && css.failed)}
      role="status" data-files-search-status title={result?.kind === 'found' && result.incomplete ? t('search.incomplete') : undefined}>
      {result === undefined || query.trim() === '' ? '' : countOf(result, t)}
    </span>
  )
  const pending = isPending && <StateDot state="ongoing" size={12} />
  const more = t(isNarrowed && !isExcluding ? 'find.excludedInEffect' : 'find.excluded')
  return (
    <div className={css.bar}>
      <div className={css.field}>
        <IconSearchOutlineRegular size={14} aria-hidden />
        <input ref={inputRef} type="search" value={query} placeholder={t('find.placeholder')} aria-label={t('find.placeholder')}
          autoComplete="off" spellCheck={false} data-files-search onChange={(event) => { onQuery(event.target.value) }}
          onKeyDown={keysOf({ ...moving, Enter: onOpen })} />
        {query !== '' && (
          <button type="button" aria-label={t('search.clear')} title={t('search.clear')} data-files-search-clear onClick={onClear}>
            <IconCloseOutlineRegular size={14} />
          </button>
        )}
      </div>
      <div className={css.line}>
        {isExcluding ? <label htmlFor={label}>{t('find.excluded')}</label> : <>{count}{pending}</>}
        <Tooltip label={more} side="bottom" portal>
          <button type="button" className={css.more} aria-label={more} aria-expanded={isExcluding} data-files-exclude-toggle
            data-in-effect={(isNarrowed && !isExcluding) || undefined} onClick={() => { setExcluding(!isExcluding) }}>
            <IconEllipsisOutlineRegular size={16} />
          </button>
        </Tooltip>
      </div>
      {isExcluding && (
        <>
          <div className={css.field}>
            <input id={label} type="text" value={excluded} autoComplete="off" spellCheck={false} data-files-excluded
              onChange={(event) => { onExcluded(event.target.value) }} onKeyDown={keysOf(moving)} />
            <Tooltip label={t('find.useIgnoreFiles')} side="bottom" portal>
              <button type="button" className={css.gear} aria-label={t('find.useIgnoreFiles')} aria-pressed={isIgnoring} data-files-use-ignore-files
                onClick={() => { onIgnoring(!isIgnoring) }}>
                <IgnoreFilesIcon />
              </button>
            </Tooltip>
          </div>
          <div className={css.line}>{count}{pending}</div>
        </>
      )}
    </div>
  )
}
