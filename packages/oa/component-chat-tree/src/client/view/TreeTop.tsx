/**
 * The tree's top row (对话规格 3.1, 图 01): 「✎ 新对话」 always; on its right the archived entry (only when something is
 * archived, with how many), 「显示和筛选」 (a dot while a filter is on) and the magnifier.
 * @module
 */
import type { KeyboardEventHandler, MouseEvent, RefObject } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Command, TreeSnapshot } from '@openatelier/chat-tree-model'
import { TreeIcon } from './icons.tsx'
import css from './tree.module.css'

/** The top row's drawings: one icon column, 16 at UI size 14 (v1 tree.module.css `--row-icon`). */
const TOP_ICON_PX = 16
/** The display menu starts 24 px before its button in both layouts (14 and 17b), even when the tree is wider. */
const DISPLAY_MENU_OFFSET = { x: -24, y: 2 } as const

/**
 * @param props.snapshot - the tree's state now.
 * @param props.t - the tab's dictionary.
 * @param props.send - sends a command to the tree's model.
 * @param props.pointNew - lights where a new conversation opens.
 * @param props.openDisplayMenu - opens 「显示和筛选」 under its button.
 * @returns the row.
 */
export function TreeTop({ snapshot, t, send, openDisplayMenu, searchInput, onSearchKey, displayOpen, pointNew }: {
  readonly snapshot: TreeSnapshot
  readonly t: TranslateNS<'oaChatTree'>
  readonly send: (command: Command) => void
  readonly searchInput: RefObject<HTMLInputElement | null>
  readonly onSearchKey: KeyboardEventHandler<HTMLInputElement>
  readonly displayOpen: boolean
  /** The pointer came onto 「新对话」 or left it: where it opens lights. */
  readonly pointNew: (isOn: boolean) => void
  readonly openDisplayMenu: (at: { readonly x: number; readonly y: number }) => void
}) {
  const { toolbar, search, archive } = snapshot
  if (search) {
    return <div className={css.search}>
      <TreeIcon role="search" size={TOP_ICON_PX} />
      <input ref={searchInput} role="searchbox" aria-label={t('top.search')} placeholder={t('search.placeholder')}
        onKeyDown={onSearchKey}
        value={search.query} onChange={(event) => { send({ type: 'query', value: event.currentTarget.value }) }}
        onBlur={() => { send({ type: 'blurSearch' }) }} />
      <button type="button" className={css.barButton} aria-label={t('search.exit')}
        onClick={() => { send({ type: 'exitSearch' }) }}><TreeIcon role="clear" size={14} /></button>
    </div>
  }
  if (archive) {
    const project = archive.project === null ? t('section.unassigned') : snapshot.projects.find(p => p.id === archive.project)?.title
    return <div className={css.top}>
      <button type="button" className={css.topButton} onClick={() => { send({ type: 'escape' }) }}>
        <TreeIcon role="back" size={TOP_ICON_PX} />
        <span>{t('archive.count', { count: archive.count })}</span>
      </button>
      {project && <span className={css.scope}>
        <span>{t('archive.scope', { name: project })}</span>
        <button type="button" aria-label={t('archive.all')} className={css.mini}
          onClick={() => { send({ type: 'clearArchiveFilter' }) }}><TreeIcon role="clear" size={14} /></button>
      </span>}
    </div>
  }
  const openDisplay = (event: MouseEvent<HTMLButtonElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    openDisplayMenu({ x: box.left + DISPLAY_MENU_OFFSET.x, y: box.bottom + DISPLAY_MENU_OFFSET.y })
  }
  return (
    <div className={css.top}>
      {toolbar.includes('new') && <button type="button" disabled={!snapshot.canCreate} className={css.topButton}
        onMouseEnter={() => { pointNew(true) }}
        onMouseLeave={() => { pointNew(false) }}
        onClick={(event) => {
          pointNew(false)
          send({ type: 'invoke', key: 'tab', action: 'new', inNewCard: event.shiftKey })
        }}>
        <TreeIcon role="newConversation" size={TOP_ICON_PX} />
        <span>{t('top.new')}</span>
      </button>}
      {toolbar.includes('showArchive')
        ? (
          <button
            type="button"
            className={`${css.barButton} ${css.archivedButton}`}
            title={t('top.archived')}
            aria-label={t('top.archived')}
            onClick={() => { send({ type: 'invoke', key: 'tab', action: 'showArchive' }) }}
          >
            <TreeIcon role="archived" size={TOP_ICON_PX} />
            <span>{snapshot.archivedCount}</span>
          </button>
        )
        : null}
      {toolbar.includes('display') && <button type="button" className={css.barButton} aria-expanded={displayOpen}
        title={t('top.display')} aria-label={t('top.display')} onClick={openDisplay}>
        <TreeIcon role="display" size={TOP_ICON_PX} />
        {snapshot.filtered ? <i className={css.filterDot} /> : null}
      </button>}
      {toolbar.includes('search') && <button
        type="button"
        className={css.barButton}
        title={t('top.search')}
        aria-label={t('top.search')}
        onClick={() => { send({ type: 'invoke', key: 'tab', action: 'search' }) }}
      >
        <TreeIcon role="search" size={TOP_ICON_PX} />
      </button>}
    </div>
  )
}
