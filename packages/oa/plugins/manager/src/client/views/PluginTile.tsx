// Adapted from the OpenAtelier 2.0 plugin tile (MIT, see NOTICE).
import type { CSSProperties } from 'react'
import type { PluginIcon } from '@openatelier/contracts-plugin'
import { paletteVar } from '@openatelier/frontend-ui-base'
import { Icon } from '@openatelier/frontend-ui-react'
import css from './Plugins.module.css'

export function pluginColorStyle({ color }: PluginIcon): CSSProperties {
  const variables: Record<string, string> = { '--oa-plugin-color': paletteVar(color) }
  return variables
}

export function PluginTile({ icon, size, className = '' }: { icon: PluginIcon; size: 48 | 56 | 72; className?: string }) {
  const scale: Record<string, number> = { '--oa-plugin-glyph-scale': size / 48 }
  const style = { ...pluginColorStyle(icon), ...scale, width: size, height: size, borderRadius: Math.round(size * .27) }
  return <span className={`${css.tile} ${className}`} style={style} data-oa-plugin-tile="">
    <Icon name={icon.glyph} size={24} className={css.glyph} />
  </span>
}
