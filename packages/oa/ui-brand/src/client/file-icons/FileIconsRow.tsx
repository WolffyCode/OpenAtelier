/** The general settings' row that chooses a file icon theme; there is none while Material is the only one. */
import { useCallback, useState, type ReactNode } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { FileIconsService } from './contract.ts'
import css from './FileIconsRow.module.css'

/** What the registration hands the row. */
export interface FileIconsRowInjected {
  readonly hooks: {
    readonly themes: FileIconsService['themes']
    readonly current: FileIconsService['current']
  }
  readonly choose: FileIconsService['choose']
}

type Props = PropsRuntime<'settings.general.group.display.item'> & PropsLocale<'oaFileIcons'> & InjectFace<FileIconsRowInjected>

/**
 * Draw the row.
 * @param props - the themes, the one in force, the choice and the copy.
 * @returns the row, or nothing while there is nothing to choose.
 */
export function FileIconsRow({ useThemes, useCurrent, choose, t }: Props): ReactNode {
  const themes = useThemes(value => value)
  const current = useCurrent(value => value)
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const select = useCallback((id: string): void => {
    choose(id)
    setOpen(false)
  }, [choose])
  if (themes.length < 2) return null
  return (
    <div className={css.row}>
      <div className={css.title}>{t('title')}</div>
      <Menu open={isOpen} onClose={close} items={[...themes]} selectedId={current} onSelect={select} align="end" portal anchor={(
        <button type="button" className={css.selector} aria-haspopup="menu" aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>
          {themes.find(theme => theme.id === current)?.label}
          <IconChevronDownOutlineRegular className={css.chevron} />
        </button>
      )} />
    </div>
  )
}
