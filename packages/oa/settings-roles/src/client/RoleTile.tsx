/** The picture of a role. */
import type { RolePicture } from '@openatelier/agent-contracts/roles'
import { initialOf, nameColor } from '@openatelier/ui-brand/client/palette'
import { PLUGIN_TILE_CLASS, pluginColorStyle, PluginTile, type PluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { ShownRole } from './roles-model.ts'
import css from './Roles.module.css'

const SIZE = 40
const LOOKS: Readonly<Record<RolePicture, PluginIcon>> = {
  general: { glyph: 'lucide/bot', color: 'sky' }, review: { glyph: 'lucide/shield-check', color: 'lime' },
  writing: { glyph: 'lucide/book-open', color: 'apricot-light' }, pages: { glyph: 'lucide/brush', color: 'orchid' },
}

/**
 * Draw the picture of a role: its drawing, else the first letter of its name.
 * @param props - the role.
 * @returns the tile.
 */
export function RoleTile({ role: { picture, name } }: { readonly role: Pick<ShownRole, 'picture' | 'name'> }) {
  if (picture !== undefined) return <PluginTile icon={LOOKS[picture]} size={SIZE} />
  return <span className={`${PLUGIN_TILE_CLASS} ${css.letter}`} style={pluginColorStyle({ color: nameColor(name) })}>{initialOf(name)}</span>
}
