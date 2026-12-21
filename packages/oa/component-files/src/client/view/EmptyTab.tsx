/**
 * A file tree tab before a directory is chosen (目录树规格 2.5): the directories opened last, and a folder let go over it
 * opens in it.
 * @module
 */
import { useState, type DragEvent, type ReactNode } from 'react'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { relativeTime } from '@openatelier/shell/client/relative-time'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { TreeDrag } from '../dragging.ts'
import type { RecentDirectory } from '../kept.ts'
import type { FilesTranslate } from '../menu.ts'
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

/**
 * The tab's body below its first row.
 * @param props - the directories, the window's drag, and what opens and forgets a directory.
 * @returns the list, or what to do when it is empty.
 */
export function EmptyTab({ recent, drag, open, forget, refuse, t }: {
  readonly recent: readonly RecentDirectory[]
  readonly drag: TreeDrag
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
      <p>{t(isOver ? 'drop.open' : 'empty')}</p>
      {recent.length > 0 && (
        <>
          <h4>{t('recent')}</h4>
          <ul>
            {recent.map(({ path, openedAt }) => (
              <li key={path}>
                <button type="button" title={path} onClick={() => { open(path) }}>
                  <Icon name="lucide/folder" size={ICON_PX} />
                  <span>{workspaceTitleOf(path) || path}<small><bdi>{path}</bdi></small></span>
                  <time>{agoOf(openedAt, t)}</time>
                </button>
                <button type="button" className={css.forget} aria-label={t('recent.forget')} title={t('recent.forget')}
                  onClick={() => { forget(path) }}>
                  <Icon name="lucide/x" size={FORGET_PX} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
