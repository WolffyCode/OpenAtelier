/**
 * What a file tree tab adds to the row of its directory (目录树规格 2.1): the buttons at its end, which change the
 * directory and show the search; and the row itself where there is no tree to draw it.
 * @module
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { FileTypeIcon, Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { RecentDirectory } from '../kept.ts'
import type { FilesTranslate } from '../menu.ts'
import { folderPathOf } from '../paths.ts'
import css from './RootRow.module.css'

const ICON_PX = 16
/** The menu's row that asks for a directory; every other row is a directory by its path. */
const OTHER = 'other'

/** What tells a directory from the others of its name: the folder it is in, or its whole path where that is not enough. */
function placeOf(path: string, others: readonly RecentDirectory[]): string {
  const within = (each: string): string => workspaceTitleOf(folderPathOf(each))
  const alike = others.filter(each => workspaceTitleOf(each.path) === workspaceTitleOf(path) && within(each.path) === within(path))
  return alike.length > 1 ? path : within(path)
}

/** The directories opened last, and the way to any other. */
function choicesOf(others: readonly RecentDirectory[], t: FilesTranslate): MenuEntry[] {
  return [
    { type: 'label', id: 'recent', text: t('recent') },
    ...others.map(({ path }): MenuEntry => ({
      id: path, label: workspaceTitleOf(path) || path, note: placeOf(path, others),
      icon: <Icon name="lucide/folder" size={ICON_PX} />,
    })),
    { type: 'separator', id: 'end' },
    { id: OTHER, label: t('change.other') },
  ]
}

/**
 * The buttons at the end of the first row.
 * @param props - the directory, those opened last, the tree's controls while it is drawn, and what choosing does.
 * @returns the button that changes the directory, by a menu while there are others to go back to, and the button that shows the search.
 */
export function RootButtons({ directory, recent, controls, onPick, onOpen, t }: {
  readonly directory: string | undefined
  readonly recent: readonly RecentDirectory[]
  readonly controls: FileBrowserControls | undefined
  /** Ask for a directory. */
  readonly onPick: () => void
  readonly onOpen: (path: string) => void
  readonly t: FilesTranslate
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const others = useMemo(() => recent.filter(({ path }) => path !== directory), [recent, directory])
  const choices = useMemo(() => choicesOf(others, t), [others, t])
  const hasMenu = others.length > 0
  const close = useCallback((): void => { setOpen(false) }, [])
  const choose = useCallback((id: string): void => {
    setOpen(false)
    if (id === OTHER) onPick()
    else onOpen(id)
  }, [onPick, onOpen])
  return (
    <>
      <Menu open={isOpen && hasMenu} onClose={close} items={choices} onSelect={choose} align="end" portal autoFocus anchor={(
        <button type="button" className={css.button} title={t('change')} aria-label={t('change')}
          {...hasMenu ? { 'aria-haspopup': 'menu', 'aria-expanded': isOpen } : { 'aria-haspopup': 'dialog' }}
          data-oa-files-change onClick={() => { if (hasMenu) setOpen(!isOpen); else onPick() }}>
          <Icon name="lucide/folders" size={ICON_PX} />
        </button>
      )} />
      <button type="button" className={css.button} title={t('search')} aria-label={t('search')} disabled={controls === undefined}
        aria-expanded={controls?.isSearchOpen === true} data-oa-files-search onClick={controls?.toggleSearch}>
        <Icon name="lucide/search" size={ICON_PX} />
      </button>
    </>
  )
}

/**
 * The first row where no tree draws it: it asks for a directory, or names the one that cannot be shown.
 * @param props - the directory, what asks for one, and the buttons at the end.
 * @returns the row, with the measures of the tree's.
 */
export function FirstRow({ directory, onPick, end, t }: {
  readonly directory: string | undefined
  readonly onPick: () => void
  readonly end: ReactNode
  readonly t: FilesTranslate
}): ReactNode {
  return (
    <div className={css.row}>
      <button type="button" className={css.name} data-chosen={directory !== undefined || undefined} title={directory} onClick={onPick} data-oa-files-choose>
        <FileTypeIcon folder={directory ?? ''} size={ICON_PX} />
        <span>{directory === undefined ? t('choose') : workspaceTitleOf(directory) || directory}</span>
      </button>
      <span className={css.end}>{end}</span>
    </div>
  )
}
