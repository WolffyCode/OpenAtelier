/** The picture of a thing: what its source gives, else the first letter of its name, or what kind of thing the user brought. */
import { useEffect, useState } from 'react'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import { paletteVar, type PaletteName } from '@openatelier/ui-brand/client/palette'
import { PLUGIN_TILE_CLASS, pluginColorStyle, PluginTile, type PluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { AgentMarketModel } from './market-model.ts'
import type { Thing } from './things.ts'
import css from './AgentMarket.module.css'

const TILE = 40
const CLI_MARK = 14
const COLORS: readonly PaletteName[] = ['sky', 'lime', 'apricot', 'orchid', 'sky-light', 'lime-deep', 'apricot-light', 'graphite']
const OWN: Readonly<Record<Thing['kind'], PluginIcon>> = {
  mcp: { glyph: 'lucide/plug', color: 'graphite' }, plugin: { glyph: 'lucide/folder', color: 'apricot-light' }, skill: { glyph: 'lucide/folder', color: 'lime' },
}

/** @param thing - a thing. @returns its color, always the same for the same name. */
export function colorOf({ kind, title, sourceId }: Pick<Thing, 'kind' | 'title' | 'sourceId'>): PaletteName {
  if (sourceId === undefined) return OWN[kind].color
  const sum = Array.from(title, letter => letter.codePointAt(0) ?? 0).reduce((total, code) => total + code, 0)
  return COLORS[sum % COLORS.length] ?? 'graphite'
}

/** @param thing - a thing. @returns the style that gives what is drawn below its color. */
export function colorStyle(thing: Pick<Thing, 'kind' | 'title' | 'sourceId'>) {
  return pluginColorStyle({ color: colorOf(thing) })
}

function usePicture(model: AgentMarketModel, { sourceId, entryId, hasIcon }: Thing): string | undefined {
  const [picture, setPicture] = useState<string>()
  useEffect(() => {
    if (!hasIcon || sourceId === undefined || entryId === undefined) return undefined
    let isWanted = true
    void model.picture(sourceId, entryId).then((found) => { if (isWanted) setPicture(found) })
    return () => { isWanted = false }
  }, [model, sourceId, entryId, hasIcon])
  return picture
}

/**
 * Draw the picture.
 * @param props - the thing, and the model, which fetches pictures.
 * @returns the tile.
 */
export function ThingIcon({ thing, model }: { readonly thing: Thing; readonly model: AgentMarketModel }) {
  const picture = usePicture(model, thing)
  const [isBroken, setBroken] = useState(false)
  if (thing.sourceId === undefined) return <PluginTile icon={OWN[thing.kind]} size={TILE} className={css.tile} />
  const hasPicture = picture !== undefined && !isBroken
  const letter = /[\p{L}\p{N}]/u.exec(thing.title)?.[0].toUpperCase() ?? '?'
  return <span className={`${PLUGIN_TILE_CLASS} ${css.tile}`} style={{ color: paletteVar(colorOf(thing)) }} data-picture={hasPicture ? '' : undefined}>
    {hasPicture ? <img src={picture} alt="" onError={() => { setBroken(true) }} /> : letter}
  </span>
}

/**
 * Draw agents as their marks.
 * @param props - the agents and what is said before the name of each when it is pointed at.
 * @returns the marks.
 */
export function AgentMarks({ agents, about }: { readonly agents: readonly AgentEntry[]; readonly about: string }) {
  return <span className={css.marks}>
    {agents.map(({ id, label, icon }) => <i key={id} title={`${about} ${label}`} aria-label={label} role="img"><CliMark cliId={icon} size={CLI_MARK} /></i>)}
  </span>
}
