/** The folders beside the listing: those picked last, the favorites, the disks, and the tags. */
import { useCallback, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import type { Place, PlaceKind, TagColor } from '../../types.ts'
import { nameOf } from '../model/paths.ts'
import type { PartProps } from './parts.tsx'
import { placeText } from './words.ts'
import css from './picker.module.css'

const PLACE_ICONS: Readonly<Record<PlaceKind, IconName>> = {
  home: 'lucide/house', desktop: 'lucide/monitor', documents: 'lucide/file-text', downloads: 'lucide/download',
  applications: 'lucide/app-window', folder: 'lucide/folder', volume: 'lucide/hard-drive', cloud: 'lucide/cloud',
}
/** The colors nearest the Finder's in the application's palette; red is not in it. */
const TAG_COLORS: Readonly<Record<Exclude<TagColor, 'none'>, string>> = {
  gray: paletteVar('graphite'), green: paletteVar('lime'), purple: paletteVar('orchid'), blue: paletteVar('sky'),
  yellow: paletteVar('apricot-light'), red: 'var(--dsw-code-red)', orange: paletteVar('apricot'),
}
const ICON_PX = 14

/** The keyboard stays with the listing, which goes on from the folder chosen here. */
function keepKeyboard(event: MouseEvent): void {
  event.preventDefault()
}

function Item({ icon, label, title, isCurrent, leadsTo, onChoose }: {
  readonly icon: ReactNode
  readonly label: string
  readonly title: string
  readonly isCurrent: boolean
  /** What it leads to, handed to {@link onChoose}. */
  readonly leadsTo: string
  readonly onChoose: (leadsTo: string) => void
}): ReactNode {
  return (
    <button type="button" tabIndex={-1} className={css.place} aria-current={isCurrent} title={title} onMouseDown={keepKeyboard}
      onClick={() => { onChoose(leadsTo) }}>
      {icon}<span>{label}</span>
    </button>
  )
}

function TagDot({ color }: { readonly color: TagColor }): ReactNode {
  if (color === 'none') return <i className={css.tagDot} />
  return <i className={css.tagDot} data-colored style={{ '--picker-tag': TAG_COLORS[color] } as CSSProperties} />
}

function Section({ title, children }: { readonly title: string; readonly children: readonly ReactNode[] }): ReactNode {
  return children.length === 0 ? null : <section><h3>{title}</h3>{children}</section>
}

/**
 * Draw the places.
 * @param props - the picker.
 * @returns the sidebar; a part with nothing in it is left out.
 */
export function Sidebar({ picker, state, t }: PartProps): ReactNode {
  const { places, recent, folder, tag } = state
  const enter = useCallback((path: string): void => { picker.enter(path) }, [picker])
  const showTag = useCallback((name: string): void => { void picker.showTag(name) }, [picker])
  const isAt = (path: string): boolean => tag === undefined && path === folder
  const itemOf = (place: Place): ReactNode => (
    <Item key={place.path} icon={<Icon name={PLACE_ICONS[place.kind]} size={ICON_PX} />} label={placeText(place, t)} title={place.path}
      isCurrent={isAt(place.path)} leadsTo={place.path} onChoose={enter} />
  )
  return (
    <nav className={css.sidebar} aria-label={t('places')}>
      <Section title={t('places.recent')}>
        {recent.map(path => (
          <Item key={path} icon={<Icon name="lucide/clock" size={ICON_PX} />} label={nameOf(path)} title={path} isCurrent={isAt(path)}
            leadsTo={path} onChoose={enter} />
        ))}
      </Section>
      <Section title={t('places.favorites')}>{(places?.favorites ?? []).map(itemOf)}</Section>
      <Section title={t('places.locations')}>{(places?.locations ?? []).map(itemOf)}</Section>
      <Section title={t('places.tags')}>
        {(places?.tags ?? []).map(({ name, color }) => (
          <Item key={name} icon={<TagDot color={color} />} label={name} title={name} isCurrent={tag?.tag === name}
            leadsTo={name} onChoose={showTag} />
        ))}
      </Section>
    </nav>
  )
}
