/**
 * What a plugin says about itself: the `openatelier` field of its package.json. A package without it is no OpenAtelier
 * plugin. Everything here comes from strangers, so it is checked and cut to size, and it decides nothing about trust.
 * @module
 */
import { z } from 'zod'
import type { DeclaredIcon, PluginCategory, PluginDrawing } from '../types.ts'

/** The longest name or line, and the longest description or address. */
export const SHORT = 200
const LONG = 2000
/** The most entries of any list a plugin gives. */
export const LINES = 40
const CATEGORIES = ['cards', 'chat', 'languages', 'files', 'themes'] as const satisfies readonly PluginCategory[]

/**
 * Words for the user.
 * @param most - the longest they may be.
 * @returns one text, or one per language with English to fall back to.
 */
export function text(most: number) {
  const words = z.string().trim().min(1).max(most)
  return z.union([words, z.object({ en: words }).catchall(words)])
}

/** A name of the npm registry; it becomes part of paths. */
export const packageName = z.string().max(214).regex(/^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/u)
/** A full version of semantic versioning; it becomes part of file names. */
export const exactVersion = z.string().max(128).regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u)
/** An address a browser may open. */
export const webAddress = z.url({ protocol: /^https$/u }).max(LONG)

/** Path data of SVG and nothing else, so that a drawing holds no script, link or color. */
const outline = z.string().max(20_000).regex(/^[MmZzLlHhVvCcSsQqTtAaEe0-9 ,.+\n\r\t-]+$/u)
/** A drawing as a list gives it: read from the plugin's file by whoever made the list. */
export const drawing: z.ZodType<PluginDrawing> = z.object({ paths: z.array(outline).min(1).max(LINES), isFilled: z.boolean() })
const icon: z.ZodType<DeclaredIcon> = z.object({
  glyph: z.union([z.string().min(1).max(SHORT), drawing]), color: z.string().min(1).max(SHORT),
})

/** What a package.json and an entry of a list both say. */
export const description = z.object({
  title: text(SHORT),
  description: text(LONG),
  icon: icon.optional(),
  category: z.enum(CATEGORIES),
  author: z.string().trim().min(1).max(SHORT).optional(),
  adds: z.array(text(SHORT)).max(LINES).default([]),
  isDesktopOnly: z.boolean().default(false),
})

/** What one version needs, said by a package.json and by an entry of a list alike. */
export const requirements = z.object({
  /** The versions of the plugin interface it works with, as a range. */
  api: z.string().min(1).max(SHORT),
  /** The first application version that has that interface, for saying what to update to. */
  needsApp: exactVersion.optional(),
})

/** The `openatelier` field. */
const manifestField = description.extend(requirements.shape).extend({
  settingsPage: z.string().min(1).max(SHORT).optional(),
  /** What it keeps in its folder, in words that finish “delete … as well”. */
  keeps: text(SHORT).optional(),
})

const packageFile = z.object({
  name: packageName,
  version: exactVersion,
  openatelier: manifestField,
  dsh: z.object({ bundle: z.object({ patch: z.union([z.string(), z.array(z.string())]) }) }),
  scripts: z.record(z.string(), z.string()).optional(),
})

/** What is read of a plugin's package.json. */
export type PluginManifest = z.output<typeof packageFile>

/**
 * Read a package.json.
 * @param content - the text of the file.
 * @returns what it says; undefined when it is not one of an OpenAtelier plugin.
 */
export function readManifest(content: string): PluginManifest | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (_error) {
    // Not JSON: no plugin.
    return undefined
  }
  return packageFile.safeParse(parsed).data
}

/** The scripts a package manager runs by itself when it installs a package. */
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'] as const

/**
 * The commands installing a package runs.
 * @param manifest - its package.json.
 * @returns the commands, in the order they run.
 */
export function installCommands({ scripts = {} }: PluginManifest): readonly string[] {
  return INSTALL_SCRIPTS.map(name => scripts[name]).filter(command => command !== undefined)
}

/**
 * A glyph that is a file of the package, not a name of the icon table.
 * @param manifest - its package.json.
 * @returns the file's path in the package.
 */
export function glyphFileOf({ openatelier }: PluginManifest): string | undefined {
  const glyph = openatelier.icon?.glyph
  return typeof glyph === 'string' && glyph.startsWith('./') && glyph.endsWith('.svg') ? glyph.slice(2) : undefined
}

const SVG_ROOT = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/u
const PATH_ELEMENT = /<path\b([^>]*?)(?:\/>|>\s*<\/path>)/gu
const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu

function attributesOf(source: string): ReadonlyMap<string, string> {
  return new Map([...source.matchAll(ATTRIBUTE)].map(([, name = '', double, single]) => [name, double ?? single ?? '']))
}

/**
 * Take the outlines out of an SVG file: a 24 by 24 drawing made of paths only. Any other element, such as a script, a
 * link, a style or a picture, makes the file unusable; colors are dropped, as the plugin's color draws it.
 * @param source - the content of the file.
 * @returns the drawing; undefined when the file is anything else.
 */
export function readDrawing(source: string): PluginDrawing | undefined {
  const [, root, body] = SVG_ROOT.exec(source) ?? []
  if (root === undefined || body === undefined) return undefined
  const rootAttributes = attributesOf(root)
  if (rootAttributes.get('viewBox')?.trim().split(/[\s,]+/u).join(' ') !== '0 0 24 24') return undefined
  const isOnlyPaths = body.replace(PATH_ELEMENT, '').trim() === ''
  if (!isOnlyPaths) return undefined
  const paths = [...body.matchAll(PATH_ELEMENT)].map(([, attributes = '']) => attributesOf(attributes))
  const stroke = paths[0]?.get('stroke') ?? rootAttributes.get('stroke') ?? 'none'
  return drawing.safeParse({ paths: paths.map(path => path.get('d') ?? ''), isFilled: stroke === 'none' }).data
}
