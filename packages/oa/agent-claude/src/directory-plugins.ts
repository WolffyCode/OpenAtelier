/** The plugins a directory's settings turn on, and what each of them runs, read from the copy Claude Code would load. */
import { stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { DirectoryTrust } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf, listOf, readFields, type Run, textOf } from '@openatelier/agent-directory/parsing'
import { readPluginPackage } from '@openatelier/agent-directory/plugin-package'

type Plugin = DirectoryTrust['plugins'][number]

const marketplaceFile = '.claude-plugin/marketplace.json'

/** @param path A path.
 * @returns Whether a directory is there.
 */
async function isDirectory(path: string): Promise<boolean> {
  const stats = await stat(path).catch(() => undefined)
  return stats?.isDirectory() === true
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
      return [...(await readPluginPackage(place, listed)).runs]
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
