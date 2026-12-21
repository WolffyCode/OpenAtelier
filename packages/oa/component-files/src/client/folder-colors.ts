/**
 * What a folder's color is drawn in: One Dark Pro's own, from the application's palette and code colors.
 * @module
 */
import { paletteVar, projectColorVar } from '@openatelier/ui-brand/client/palette'
import type { FolderColor } from './kept.ts'

const COLOR_VALUES: Readonly<Record<FolderColor, string>> = {
  red: 'var(--shiki-token-parameter)', orange: paletteVar('apricot'), yellow: paletteVar('apricot-light'), green: paletteVar('lime'),
  cyan: projectColorVar('teal'), blue: paletteVar('sky'), purple: paletteVar('orchid'),
}

/**
 * The CSS value a folder's color is drawn in.
 * @param color - the color.
 * @returns the value.
 */
export function folderColorVar(color: FolderColor): string {
  return COLOR_VALUES[color]
}
