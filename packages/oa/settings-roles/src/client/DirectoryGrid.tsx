/** The directories conversations are in, a card for each. */
import { useCallback, useState } from 'react'
import { SettingsNothing } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { PLUGIN_TILE_CLASS } from '@openatelier/ui-brand/client/plugin-icons'
import { AllSeats } from './AllSeats.tsx'
import type { PresetPartProps, Words } from './part-props.ts'
import { CARD_ROWS, InsteadOfRows, PresetCard } from './PresetCard.tsx'
import css from './Presets.module.css'
import { type DirectoryView, isChanged, isWaiting } from './presets-model.ts'
import { directoryStyle, ownSeats } from './seats.ts'
import { QuietRow, SeatRow } from './SeatRow.tsx'

/** The current one first, then those something is set in, else as they were added. */
function ranked(directories: readonly DirectoryView[]): readonly DirectoryView[] {
  const rankOf = (directory: DirectoryView): number => {
    if (directory.isCurrent) return 0
    return isChanged(directory) ? 1 : 2
  }
  return directories.toSorted((left, right) => rankOf(left) - rankOf(right))
}

function footOf(count: number, isAsking: boolean, t: Words): string {
  if (isAsking) return t('directory.look')
  return count === 0 ? t('directory.open') : t('directory.count', { count })
}

function DirectoryCard({ directory, onOpen, ...parts }: PresetPartProps & {
  readonly directory: DirectoryView
  readonly onOpen: (directory: DirectoryView) => void
}) {
  const { model, t } = parts
  const { path, shownPath, name, isCurrent, clis, items } = directory
  const own = ownSeats(clis)
  const isAsking = items.some(isWaiting)
  const rows = own.slice(0, CARD_ROWS)
  const hasRoom = rows.length > 0 && rows.length < CARD_ROWS
  return <PresetCard style={directoryStyle(directory)} data-directory="" data-oa-preset-directory={path}
    tile={<span className={`${PLUGIN_TILE_CLASS} ${css.folder}`}><Icon name="lucide/folder" size={22} /></span>}
    title={<button type="button" title={name} onClick={() => { model.showDirectory(path) }}>{name}</button>}
    about={<><code title={path}>{shownPath}</code>{isCurrent && <em>{t('directory.current')}</em>}</>}
    end={<Icon name="lucide/chevron-right" size={14} />} foot={footOf(own.length, isAsking, t)} isWarning={isAsking}
    all={own.length > CARD_ROWS ? { label: t('all.seats', { count: own.length }), open: () => { onOpen(directory) } } : undefined}
    rows={<>
      {rows.map(seat => <SeatRow key={seat.key} isWithCli isFixed seat={seat} place={directory} {...parts} />)}
      {rows.length === 0 && <InsteadOfRows icon={<Icon name="lucide/globe" size={20} />}>{t('directory.follows')}</InsteadOfRows>}
      {hasRoom && <QuietRow icon={<Icon name="lucide/globe" size={14} />}>{t('directory.rest')}</QuietRow>}
    </>} />
}

/**
 * Draw the cards, or why there is none.
 * @param props - the presets and what is looked for.
 * @returns the cards.
 */
export function DirectoryGrid({ query, ...parts }: PresetPartProps & { readonly query: string }) {
  const { view: { directories }, t } = parts
  // What was set as the box was opened stays in it, so that nothing goes from under the pointer.
  const [opened, setOpened] = useState<{ readonly path: string; readonly keys: ReadonlySet<string> }>()
  const open = useCallback(({ path, clis }: DirectoryView): void => {
    setOpened({ path, keys: new Set(ownSeats(clis).map(({ key }) => key)) })
  }, [])
  const close = useCallback((): void => { setOpened(undefined) }, [])
  if (directories.length === 0) {
    return <SettingsNothing icon="lucide/folder" title={t('directory.none')}><p>{t('directory.none.about')}</p></SettingsNothing>
  }
  const typed = query.trim().toLowerCase()
  const isFound = ({ path, shownPath }: DirectoryView): boolean => [path, shownPath].some(written => written.toLowerCase().includes(typed))
  const found = ranked(directories).filter(isFound)
  const shown = directories.find(({ path }) => path === opened?.path)
  const seats = shown?.clis.flatMap(({ own, providers }) => [own, ...providers]).filter(({ key }) => opened?.keys.has(key) === true) ?? []
  return <>
    <div className={css.cards}><div>
      {found.map(directory => <DirectoryCard key={directory.path} {...parts} directory={directory} onOpen={open} />)}
    </div></div>
    {found.length === 0 && <SettingsNothing isSmall icon="lucide/search" title={t('directory.notFound', { query: query.trim() })} />}
    {shown !== undefined && <AllSeats {...parts} isWithCli title={t('all.directory', { directory: shown.name })} about={t('all.directory.about')}
      style={directoryStyle(shown)} seats={seats} place={shown} onClose={close} />}
  </>
}
