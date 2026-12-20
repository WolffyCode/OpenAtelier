/**
 * The tree's top row (对话规格 3.1, 图 01): 「✎ 新对话」 always; on its right the archived entry (only when something is
 * archived, with how many), 「显示和筛选」 (a dot while a filter is on) and the magnifier.
 * @module
 */
import type { MouseEvent } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Command, TreeSnapshot } from '@openatelier/chat-tree-model'
import { TreeIcon } from './icons.tsx'
import css from './tree.module.css'

/** The top row's drawings: one icon column, 16 at UI size 14 (v1 tree.module.css `--row-icon`). */
const TOP_ICON_PX = 16

/**
 * @param props.snapshot - the tree's state now.
 * @param props.t - the tab's dictionary.
 * @param props.send - sends a command to the tree's model.
 * @param props.openDisplayMenu - opens 「显示和筛选」 under its button.
 * @returns the row.
 */
export function TreeTop({ snapshot, t, send, openDisplayMenu }: {
  readonly snapshot: TreeSnapshot
  readonly t: TranslateNS<'oaChatTree'>
  readonly send: (command: Command) => void
  readonly openDisplayMenu: (at: { readonly x: number; readonly y: number }) => void
}) {
  const { toolbar } = snapshot
  const openDisplay = (event: MouseEvent<HTMLButtonElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    openDisplayMenu({ x: box.left, y: box.bottom })
  }
  return (
    <div className={css.top} data-dim={snapshot.connection.phase === 'offline'}>
      {toolbar.includes('new') && <button type="button" disabled={!snapshot.canCreate} className={css.topButton} onClick={() => { send({ type: 'invoke', key: 'tab', action: 'new' }) }}>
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
      {toolbar.includes('display') && <button type="button" className={css.barButton} title={t('top.display')} aria-label={t('top.display')} onClick={openDisplay}>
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
