/** The picture of a host: what kind of computer it is, in the color the user gave it. */
import type { CSSProperties } from 'react'
import type { HostEntry, HostIcon, HostLinkState } from '@openatelier/hosts/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import css from './HostTile.module.css'

/** What each kind of computer is drawn as. */
export const HOST_PICTURES: Readonly<Record<HostIcon, IconName>> = {
  laptop: 'lucide/laptop', desktop: 'lucide/monitor', server: 'lucide/hard-drive', cloud: 'lucide/cloud', home: 'lucide/house',
}

/** The sizes of a tile, and of the icon in it. */
const ICON_SIZES = { small: 16, medium: 24, large: 36 } as const

/**
 * Give what is drawn within an element the color of a host.
 * @param color - the color.
 * @returns the element's style.
 */
export function hostColorStyle(color: string): CSSProperties {
  return { '--host-color': paletteVar(color) } as CSSProperties
}

/**
 * Draw the dot that says how a link does; its words stand beside it.
 * @param props - the state.
 * @returns the dot.
 */
export function HostDot({ state }: { readonly state: HostLinkState }) {
  return <i className={css.dot} data-state={state} aria-hidden="true" />
}

/**
 * Draw the tile.
 * @param props - the host's look, the size, and the state of its link when a dot is to say it.
 * @returns the tile.
 */
export function HostTile({ icon, color, size, state, className }: Pick<HostEntry, 'icon' | 'color'> & {
  readonly size: keyof typeof ICON_SIZES
  readonly className?: string | undefined
  readonly state?: HostLinkState
}) {
  return <span className={[css.tile, className].filter(Boolean).join(' ')} data-size={size} style={hostColorStyle(color)}>
    <Icon name={HOST_PICTURES[icon]} size={ICON_SIZES[size]} />
    {state !== undefined && <HostDot state={state} />}
  </span>
}
