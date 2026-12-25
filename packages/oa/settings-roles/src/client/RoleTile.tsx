/** The picture of a role, on its ground or alone. */
import type { CSSProperties } from 'react'
import type { RolePicture } from '@openatelier/agent-contracts/roles'
import { initialOf, nameColor } from '@openatelier/ui-brand/client/palette'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { PLUGIN_TILE_CLASS, pluginColorStyle, PluginTile, type PluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { ShownRole } from './roles-model.ts'
import css from './Roles.module.css'

const LOOKS: Readonly<Record<RolePicture, PluginIcon>> = {
  general: { glyph: 'lucide/bot', color: 'sky' }, review: { glyph: 'lucide/shield-check', color: 'lime' },
  writing: { glyph: 'lucide/book-open', color: 'apricot-light' }, pages: { glyph: 'lucide/brush', color: 'orchid' },
}

/** Each size a picture comes in, in pixels, with its corner and its letter. */
const SIZES = { 40: { corner: 11, letter: 17 }, 30: { corner: 9, letter: 13 } } as const
const MARK_SIZE = 15

type Pictured = Pick<ShownRole, 'picture' | 'name'>

/** @param role - a role. @returns the style that gives its color to what is drawn below, as `--oa-plugin-color`. */
export function roleStyle({ picture, name }: Pictured): CSSProperties {
  return pluginColorStyle({ color: picture === undefined ? nameColor(name) : LOOKS[picture].color })
}

/**
 * Draw the picture of a role: its drawing, else the first letter of its name.
 * @param props - the role.
 * @returns the tile.
 */
export function RoleTile({ role, size = 40 }: { readonly role: Pictured; readonly size?: keyof typeof SIZES }) {
  const { picture, name } = role
  if (picture !== undefined) return <PluginTile icon={LOOKS[picture]} size={size} />
  const { corner, letter } = SIZES[size]
  const style = { ...roleStyle(role), width: size, height: size, borderRadius: corner, fontSize: letter }
  return <span className={`${PLUGIN_TILE_CLASS} ${css.letter}`} style={style} aria-hidden="true">{initialOf(name)}</span>
}

/** Draw what stands on the picture of a role, without its ground. */
export function RoleMark({ role: { picture, name } }: { readonly role: Pictured }) {
  if (picture !== undefined) return <Icon name={LOOKS[picture].glyph} size={MARK_SIZE} />
  return <b className={css.markLetter} aria-hidden="true">{initialOf(name)}</b>
}
