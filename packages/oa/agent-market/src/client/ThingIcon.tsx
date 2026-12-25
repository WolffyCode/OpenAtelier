/** The picture of a thing: what its source gives, else the first letter of its name, or what kind of thing the user brought. */
import { useEffect, useState } from 'react'
import { initialOf, nameColor, type PaletteName } from '@openatelier/ui-brand/client/palette'
import { PLUGIN_TILE_CLASS, pluginColorStyle, PluginTile, type PluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { Thing } from './things.ts'
import css from './ThingIcon.module.css'

const TILE = 40
/** The corners and the letter, as parts of the side. */
const CORNER = 0.28
const LETTER = 0.43
const OWN: Readonly<Record<Thing['kind'], PluginIcon>> = {
  mcp: { glyph: 'lucide/plug', color: 'graphite' }, plugin: { glyph: 'lucide/folder', color: 'apricot-light' }, skill: { glyph: 'lucide/folder', color: 'lime' },
}

/** @param thing - a thing. @returns its color, always the same for the same name. */
export function colorOf({ kind, title, sourceId }: Pick<Thing, 'kind' | 'title' | 'sourceId'>): PaletteName {
  return sourceId === undefined ? OWN[kind].color : nameColor(title)
}

/** @param thing - a thing. @returns the style that gives what is drawn below its color. */
export function colorStyle(thing: Pick<Thing, 'kind' | 'title' | 'sourceId'>) {
  return pluginColorStyle({ color: colorOf(thing) })
}

/** Fetches the picture a source gives a thing, as an address to show. */
export type PictureOf = (sourceId: string, id: string) => Promise<string | undefined>

function usePicture(pictureOf: PictureOf, { sourceId, entryId, hasIcon }: Thing): string | undefined {
  const [picture, setPicture] = useState<string>()
  useEffect(() => {
    if (!hasIcon || sourceId === undefined || entryId === undefined) return undefined
    let isWanted = true
    void pictureOf(sourceId, entryId).then((found) => { if (isWanted) setPicture(found) })
    return () => { isWanted = false }
  }, [pictureOf, sourceId, entryId, hasIcon])
  return picture
}

/**
 * Draw the picture.
 * @param props - the thing, what fetches pictures and the side of the tile in px.
 * @returns the tile.
 */
export function ThingIcon({ thing, pictureOf, size = TILE }: {
  readonly thing: Thing
  readonly pictureOf: PictureOf
  readonly size?: number
}) {
  const picture = usePicture(pictureOf, thing)
  const [isBroken, setBroken] = useState(false)
  if (thing.sourceId === undefined) return <PluginTile icon={OWN[thing.kind]} size={size} />
  const hasPicture = picture !== undefined && !isBroken
  const look = {
    ...colorStyle(thing), width: size, height: size, borderRadius: Math.round(size * CORNER),
    fontSize: Math.round(size * LETTER),
  }
  return <span className={`${PLUGIN_TILE_CLASS} ${css.tile}`} style={look} data-picture={hasPicture ? '' : undefined}>
    {hasPicture ? <img src={picture} alt="" onError={() => { setBroken(true) }} /> : initialOf(thing.title)}
  </span>
}
