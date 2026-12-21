/**
 * The icons of the tree's menus that no table has: a folder's color, and a program's own icon.
 * @module
 */
import type { ReactNode } from 'react'
import type { ContextMenuIcon } from '@deepseek-ai/dsh-client-ui-context-menu/client'

const ICON_PX = 16
const DOT_RADIUS = 5

/**
 * Draw one.
 * @param props - the icon a row was given: `src` for a program, `value` for a color.
 * @returns the icon; nothing for a program without one.
 */
export function FilesMenuIcon({ icon }: { readonly icon: ContextMenuIcon }): ReactNode {
  if (icon.src !== undefined) return <img src={icon.src} width={ICON_PX} height={ICON_PX} alt="" />
  if (icon.value === undefined) return null
  return (
    <svg width={ICON_PX} height={ICON_PX} viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r={DOT_RADIUS} fill={icon.value} />
    </svg>
  )
}
