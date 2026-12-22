/**
 * A file tree tab before a directory is chosen (目录树规格 2.5): it asks for one, offers the directories opened last,
 * and a folder let go over it opens in it.
 * @module
 */
import { useState, type DragEvent, type ReactNode } from 'react'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { abbreviateHomePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { relativeTime } from '@openatelier/shell/client/relative-time'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { TreeDrag } from '../dragging.ts'
import type { RecentDirectory } from '../kept.ts'
import type { FilesTranslate } from '../menu.ts'
import { folderPathOf } from '../paths.ts'
import { droppedFiles } from './dropping.tsx'
import css from './empty.module.css'

const ICON_PX = 16
const FORGET_PX = 12

function agoOf(at: number, t: FilesTranslate): string {
  const time = relativeTime(at, Date.now())
  switch (time.kind) {
    case 'now': return t('time.now')
    case 'minutes': return t('time.minutes', { count: String(time.n) })
    case 'hours': return t('time.hours', { count: String(time.n) })
    case 'yesterday': return t('time.yesterday')
    case 'weekday':
    case 'date':
    case 'fullDate': return new Date(at).toLocaleDateString(undefined, { month: '2-digit', day: '2-digit' })
  }
}

/** The folder of the default file icons (Material Icon Theme, MIT), in one color of the page's own. */
function BigFolder(): ReactNode {
  return (
    <svg className={css.folder} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="m6.922 3.768-.644-.536A1 1 0 0 0 5.638 3H2a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H7.562a1 1 0 0 1-.64-.232" />
    </svg>
  )
}

/**
 * The tab's body while it has no directory.
 * @param props - the directories opened last, the home directory, the window's drag, and what asks for, opens and forgets a directory.
 * @returns the page.
 */
export function EmptyTab({ recent, home, drag, choose, open, forget, refuse, t }: {
  readonly recent: readonly RecentDirectory[]
  /** The home directory of the computer the folders are on, while it is known. */
  readonly home: string | undefined
  readonly drag: TreeDrag
  /** Ask for a directory. */
  readonly choose: () => void
  readonly open: (path: string) => void
  readonly forget: (path: string) => void
  /** Say why nothing opened. */
  readonly refuse: (words: string) => void
  readonly t: FilesTranslate
}): ReactNode {
  const [isOver, setOver] = useState(false)
  const onDragOver = (event: DragEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setOver(true)
  }
  const onDrop = (event: DragEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setOver(false)
    const dropped = droppedFiles(event.dataTransfer, drag)
    drag.end()
    const [first, ...others] = dropped?.items ?? []
    if (first === undefined) refuse(t('drop.noPath'))
    else if (!first.isFolder || others.length > 0) refuse(t('drop.oneFolder'))
    else open(first.path)
  }
  return (
    <div className={css.empty} data-over={isOver || undefined} data-oa-files-empty
      onDragOver={onDragOver} onDragLeave={() => { setOver(false) }} onDrop={onDrop}>
      <div className={css.start}>
        <BigFolder />
        <h3>{t('empty')}</h3>
        <p>{t(isOver ? 'drop.open' : 'empty.drop')}</p>
        <button type="button" className={css.choose} aria-haspopup="dialog" onClick={choose} data-oa-files-choose>{t('choose')}</button>
      </div>
      {recent.length > 0 && (
        <div className={css.recent}>
          <h4>{t('recent')}</h4>
          <ul>
            {recent.map(({ path, openedAt }) => (
              <li key={path} className={css.item}>
                <button type="button" className={css.open} title={path} onClick={() => { open(path) }}>
                  <FileTypeIcon folder={path} size={ICON_PX} className={css.icon} />
                  <span className={css.name}>{workspaceTitleOf(path) || path}</span>
                  <small className={css.place}>{abbreviateHomePath(folderPathOf(path), home)}</small>
                  <time className={css.time}>{agoOf(openedAt, t)}</time>
                </button>
                <button type="button" className={css.forget} aria-label={t('recent.forget')} title={t('recent.forget')}
                  onClick={() => { forget(path) }}>
                  <Icon name="lucide/x" size={FORGET_PX} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
