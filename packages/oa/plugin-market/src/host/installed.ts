/** The interface plugins a user installed in this profile, read from the package manager's own files. @module */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BundleInfo, PluginInfo } from '@deepseek-ai/dsh-plugin-manager/types'
import type { DeclaredIcon } from '../types.ts'
import { readManifest, type PluginManifest } from './manifest.ts'
import { iconOf } from './package-file.ts'

/** What is read of the package manager. */
export interface InstalledSources {
  listBundles(options: { readonly names: readonly string[] }): Promise<readonly BundleInfo[]>
  listPlugins(): Promise<readonly PluginInfo[]>
}

/** An installed plugin as its files are now. */
export interface InstalledFiles {
  readonly id: string
  /** Undefined when its files are gone or damaged. */
  readonly manifest?: PluginManifest
  readonly icon?: DeclaredIcon
  readonly isEnabled: boolean
  /** Why it does not run although it is turned on. */
  readonly failure?: string
  /** The package manager refuses it for the version of the harness it names. */
  readonly isIncompatible: boolean
}

async function dependenciesOf(profile: string): Promise<readonly string[]> {
  const { dependencies = {} } = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
  return Object.keys(dependencies)
}

/**
 * Read what a plugin's folder says about it.
 * @param folder - the folder with its package.json.
 * @returns its manifest and icon; neither when it is no plugin.
 */
export async function filesOf(folder: string): Promise<Pick<InstalledFiles, 'manifest' | 'icon'>> {
  const read = (path: string): Promise<string | undefined> =>
    readFile(join(folder, path), 'utf8').catch((_error: unknown) => undefined /* A file that is not there. */)
  const manifest = readManifest(await read('package.json') ?? '')
  if (manifest === undefined) return {}
  const glyph = manifest.openatelier.icon?.glyph
  const drawing = typeof glyph === 'string' && glyph.startsWith('./') ? await read(glyph) : undefined
  const icon = iconOf(manifest, () => drawing)
  return { manifest, ...icon === undefined ? {} : { icon } }
}

/**
 * Read the installed interface plugins. A bundle that is not one, such as those of the harness, is left out.
 * @param profile - the profile's folder.
 * @param sources - the package manager.
 * @param isRecorded - whether a package was installed as a plugin, for one whose files are gone.
 * @returns the plugins, in the order they were installed.
 */
export async function readInstalled(
  profile: string, sources: InstalledSources, isRecorded: (id: string) => boolean,
): Promise<readonly InstalledFiles[]> {
  const names = await dependenciesOf(profile)
  if (names.length === 0) return []
  const bundles = (await sources.listBundles({ names })).filter(({ installed, removable, official }) => installed && removable && !official)
  const failures = new Map((await sources.listPlugins()).map(({ entryId, fiberPhase, diagnostic }) => [
    entryId, fiberPhase === 'failed' ? diagnostic ?? fiberPhase : undefined,
  ]))
  const plugins = await Promise.all(bundles.map(async ({ name, enabled, error, rows }): Promise<InstalledFiles> => {
    const failed = rows.map(({ entryId }) => entryId === undefined ? undefined : failures.get(entryId)).find(text => text !== undefined)
    const failure = failed ?? (error === undefined ? undefined : error.diagnostic ?? error.code)
    return {
      id: name, ...await filesOf(join(profile, 'node_modules', name)), isEnabled: enabled,
      isIncompatible: error?.code === 'incompatible-version', ...failure === undefined ? {} : { failure },
    }
  }))
  return plugins.filter(({ id, manifest }) => manifest !== undefined || isRecorded(id))
}
