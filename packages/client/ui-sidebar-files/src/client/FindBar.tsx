/**
 * The search bar of a tree whose owner chose how it finds: by name, with what was found left alone or marked in the
 * tree, and by the rules that also say what the tree lists. The keyboard stays in the field, and the arrows move the
 * selection below it.
 */
import type { KeyboardEvent, ReactNode, Ref, RefObject } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular, IconSearchOutlineRegular, IconSlidersTwoOutlineRegular, StateDot, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TreeHandle } from './FileTree.tsx'
import type {} from './locales.ts'
import type { FilesSearchResult } from './store.ts'
import css from './FindBar.module.css'

/** How a tree finds, as its owner keeps it. */
export interface TreeFinding {
  /** `filter` leaves only what was found, `mark` leaves the tree as it is and marks it there. */
  readonly shows: 'filter' | 'mark'
  /** Only names that have the letters in a row, not at the humps of a name. */
  readonly isExact: boolean
  /** Names never looked into, whatever the rules say. Keep it stable between renders. */
  readonly skips: readonly string[]
  /** The reader chose otherwise. @param change - what. */
  readonly onChange: (change: Partial<Pick<TreeFinding, 'shows' | 'isExact'>>) => void
}

/** What to say of what a search found so far. */
function countOf(result: FilesSearchResult, at: number | undefined, t: TranslateNS<'sidebarFiles'>): string {
  if (result.kind === 'failed') return t('find.failed')
  const { count, total, truncated, searchedFirst } = result
  const written = (value: number): string => value.toLocaleString('en-US')
  const found = (): string => {
    if (count === 0) return t('find.none')
    if (truncated) return t('find.cut', { count: written(count), total: written(total) })
    return at === undefined ? t('find.count', { count: written(count) }) : `${written(at)} / ${written(count)}`
  }
  return searchedFirst === undefined ? found() : `${found()} · ${t('search.searchedFirst', { count: written(searchedFirst) })}`
}

/**
 * Draw the bar.
 * @param props - the text, what came of it, how it finds, and what its keys and buttons do.
 * @returns the field, and below it the choices and how much was found.
 */
export function FindBar({
  query, result, isPending, at, finding, inputRef, rulesButton, isRulesOpen, tree, onQuery, onRules, onStep, onOpen, onLeave, t,
}: {
  readonly query: string
  readonly result: FilesSearchResult | undefined
  readonly isPending: boolean
  /** Which of the marked entries is selected, from 1. */
  readonly at: number | undefined
  readonly finding: TreeFinding
  readonly inputRef: Ref<HTMLInputElement>
  readonly rulesButton: RefObject<HTMLButtonElement | null>
  readonly isRulesOpen: boolean
  readonly tree: RefObject<TreeHandle | null>
  readonly onQuery: (text: string) => void
  readonly onRules: () => void
  /** Go to the next marked entry, or the one before. */
  readonly onStep: (step: 1 | -1) => void
  /** Open the selected entry. */
  readonly onOpen: () => void
  readonly onLeave: () => void
  readonly t: TranslateNS<'sidebarFiles'>
}): ReactNode {
  const { shows, isExact, onChange } = finding
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    switch (event.key) {
      case 'ArrowDown': tree.current?.move(1); break
      case 'ArrowUp': tree.current?.move(-1); break
      case 'Escape': onLeave(); break
      case 'Enter':
        if (shows === 'mark') onStep(event.shiftKey ? -1 : 1)
        else onOpen()
        break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  const markedAt = shows === 'mark' ? at : undefined
  const said = result === undefined || query.trim() === '' ? '' : countOf(result, markedAt, t)
  return (
    <div className={css.bar}>
      <div className={css.field}>
        <IconSearchOutlineRegular size={14} aria-hidden />
        <input ref={inputRef} type="search" value={query} placeholder={t('find.placeholder')} aria-label={t('find.placeholder')}
          autoComplete="off" spellCheck={false} data-files-search onChange={(event) => { onQuery(event.target.value) }} onKeyDown={onKeyDown} />
        {isPending && <StateDot state="ongoing" size={12} />}
        <button type="button" aria-label={t('find.leave')} title={t('find.leave')} onClick={onLeave}><IconCloseOutlineRegular size={14} /></button>
      </div>
      <div className={css.choices}>
        <div className={css.modes} role="radiogroup" aria-label={t('find.shows')}>
          {(['filter', 'mark'] as const).map(each => (
            <button key={each} type="button" role="radio" aria-checked={shows === each} onClick={() => { onChange({ shows: each }) }}>
              {t(`find.${each}`)}
            </button>
          ))}
        </div>
        <Tooltip label={t('find.exactHint')} side="bottom" portal>
          <button type="button" className={css.choice} aria-pressed={isExact} onClick={() => { onChange({ isExact: !isExact }) }}>{t('find.exact')}</button>
        </Tooltip>
        <Tooltip label={t('find.rules')} side="bottom" portal>
          <button ref={rulesButton} type="button" className={clsx(css.choice, css.rules)} aria-label={t('find.rules')} aria-haspopup="dialog"
            aria-expanded={isRulesOpen} data-files-search-settings-toggle
            // Pressing it while the panel is open must not move the keyboard out of the panel first, which would close it before the click.
            onMouseDown={(event) => { if (isRulesOpen) event.preventDefault() }} onClick={onRules}>
            <IconSlidersTwoOutlineRegular size={14} />
          </button>
        </Tooltip>
        <span className={clsx(css.count, result?.kind === 'found' && result.truncated && css.cut, result?.kind === 'failed' && css.failed)}
          role="status" data-files-search-status title={result?.kind === 'found' && result.incomplete ? t('search.incomplete') : undefined}>
          {said}
        </span>
      </div>
    </div>
  )
}
