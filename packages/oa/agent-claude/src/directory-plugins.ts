/** The plugins a directory's settings turn on, and what each of them runs, read from the copy Claude Code would load. */
import { stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { DirectoryTrust } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf, listOf } from './fields.ts'
import { hooksOf, readFields, type Run, serversOf } from './settings-files.ts'

type Plugin = DirectoryTrust['plugins'][number]

const manifestFile = '.claude-plugin/plugin.json'
const marketplaceFile = '.claude-plugin/marketplace.json'

/** @param value Untrusted JSON.
 * @returns The text, or undefined when it is none.
 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** @param path A path.
 * @returns Whether a directory is there.
 */
async function isDirectory(path: string): Promise<boolean> {
  const stats = await stat(path).catch(() => undefined)
  return stats?.isDirectory() === true
}

/** Part of a plugin's manifest: the content itself, or files of the plugin that hold it.
 * @param root The plugin's directory.
 * @param part What the manifest gives.
 * @returns The contents.
 * @throws When a file it names is missing or cannot be read.
 */
async function contentsOf(root: string, part: unknown): Promise<Fields[]> {
  if (part === undefined) {
    return []
  }
  const parts = Array.isArray(part) ? listOf(part) : [part]
  return Promise.all(parts.map(async (item) => {
    if (typeof item !== 'string') {
      return fieldsOf(item)
    }
    const content = await readFields(resolve(root, item))
    if (!content) {
      throw /* plain-error: The caller reports the plugin as unreadable. */ new Error('The plugin names a file it does not have')
    }
    return content
  }))
}

/** @param root The plugin's directory.
 * @param listed Its entry in the marketplace, which may add to its manifest.
 * @returns What it runs on its own.
 * @throws When part of it cannot be read.
 */
async function runsOf(root: string, listed: Fields): Promise<Run[]> {
  const manifest = await readFields(join(root, manifestFile)) ?? {}
  const hookFiles = [
    await readFields(join(root, 'hooks/hooks.json')) ?? {}, ...await contentsOf(root, manifest.hooks), ...await contentsOf(root, listed.hooks),
  ]
  const serverFiles = [
    await readFields(join(root, '.mcp.json')) ?? {}, ...await contentsOf(root, manifest.mcpServers), ...await contentsOf(root, listed.mcpServers),
  ]
  const runs = [
    // A manifest may give the events without the `hooks` around them, and a server file the servers without `mcpServers`.
    ...hookFiles.flatMap(file => hooksOf('hooks' in file ? file : { hooks: file })),
    ...serverFiles.flatMap(file => serversOf('mcpServers' in file ? file.mcpServers : file)),
  ]
  // A manifest may name the standard file as well.
  const seen = new Set<string>()
  return runs.filter((run) => {
    const key = JSON.stringify(run)
    const isNew = !seen.has(key)
    seen.add(key)
    return isNew
  })
}

/** Where a marketplace is on this machine.
 * @param name Its name.
 * @param project The project's directory.
 * @param settings The project's settings, which may bring marketplaces of their own.
 * @param pluginsDirectory Claude Code's own plugin directory.
 * @returns Its directory, or undefined when it is not here.
 */
async function marketplaceOf(name: string, project: string, settings: Fields, pluginsDirectory: string): Promise<string | undefined> {
  const source = fieldsOf(fieldsOf(fieldsOf(settings.extraKnownMarketplaces)[name]).source)
  const path = textOf(source.path)
  if (source.source === 'directory' && path !== undefined) {
    return resolve(project, path)
  }
  const known = await readFields(join(pluginsDirectory, 'known_marketplaces.json')) ?? {}
  return textOf(fieldsOf(known[name]).installLocation)
}

/** @param key `plugin@marketplace`, as settings name it.
 * @param project The project's directory.
 * @param settings The project's settings.
 * @param pluginsDirectory Claude Code's own plugin directory.
 * @returns What the plugin runs, or undefined when it is not on this machine.
 * @throws When part of it cannot be read.
 */
async function inspect(key: string, project: string, settings: Fields, pluginsDirectory: string): Promise<Run[] | undefined> {
  const separator = key.lastIndexOf('@')
  const name = key.slice(0, separator)
  const marketplace = await marketplaceOf(key.slice(separator + 1), project, settings, pluginsDirectory)
  const listing = marketplace === undefined ? undefined : await readFields(join(marketplace, marketplaceFile))
  const listed = listOf(listing?.plugins).map(fieldsOf).find(plugin => plugin.name === name) ?? {}
  const installed = fieldsOf((await readFields(join(pluginsDirectory, 'installed_plugins.json')))?.plugins)
  const copies = listOf(installed[key]).map(fieldsOf).filter(({ projectPath }) => projectPath === undefined || projectPath === project)
  const source = textOf(listed.source)
  const base = textOf(fieldsOf(listing?.metadata).pluginRoot) ?? '.'
  // The project's own copy goes before the user's. One not installed yet is taken from the marketplace.
  const places = [
    ...copies.filter(({ projectPath }) => projectPath === project), ...copies.filter(({ projectPath }) => projectPath === undefined),
  ].map(({ installPath }) => textOf(installPath))
  if (marketplace !== undefined && source !== undefined) {
    places.push(resolve(marketplace, base, source))
  }
  for (const place of places) {
    if (place !== undefined && await isDirectory(place)) {
      return runsOf(place, listed)
    }
  }
  return undefined
}

/** @param project Real path of the project.
 * @param settings The project's settings, local ones applied.
 * @param pluginsDirectory Claude Code's own plugin directory.
 * @returns Every plugin the settings turn on, and what those that could be read run.
 */
export async function inspectPlugins(
  project: string, settings: Fields, pluginsDirectory: string,
): Promise<{ plugins: Plugin[]; runs: Run[] }> {
  const plugins: Plugin[] = []
  const runs: Run[] = []
  const enabled = Object.entries(fieldsOf(settings.enabledPlugins)).filter(([, value]) => value !== false && value !== null)
  for (const [name] of enabled) {
    // What cannot be read is still named, and the user is told that its content is not listed.
    const found = await inspect(name, project, settings, pluginsDirectory).catch(() => undefined)
    plugins.push({ name, readable: found !== undefined })
    runs.push(...(found ?? []).map(run => ({ ...run, plugin: name })))
  }
  return { plugins, runs }
}
