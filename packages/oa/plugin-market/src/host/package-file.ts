/**
 * A look into a package file (`.tgz`) without unpacking it to disk or running anything of it: its package.json and, when
 * that names one, the drawing of its icon.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { Parser, type ReadEntry } from 'tar'
import { OA_PLUGIN_DOWNLOAD_TOO_LARGE } from './error-codes.ts'
import { glyphFileOf, readDrawing, readManifest, type PluginManifest } from './manifest.ts'
import type { DeclaredIcon } from '../types.ts'

/** Packages are read whole into memory to check them. */
export const LARGEST_PACKAGE = 200 * 1024 * 1024
/** Unpacked, so that a small file cannot unfold into one that fills the disk. */
const LARGEST_CONTENT = 1024 * 1024 * 1024
const LARGEST_READ_FILE = 1024 * 1024

/** What was found in a package. */
export interface PackageContent {
  readonly manifest: PluginManifest
  /** The icon, with the package's own drawing in place of its file's name; undefined without a usable one. */
  readonly icon?: DeclaredIcon
}

/** npm puts everything of a package into one folder, whatever its name. */
function pathInPackage(entry: ReadEntry): string {
  return entry.path.split('/').slice(1).join('/')
}

function isReadFile(path: string): boolean {
  return path === 'package.json' || path.endsWith('.svg')
}

/** Collect the few small files a plugin is described by. */
async function describingFiles(archive: Uint8Array): Promise<ReadonlyMap<string, string> | undefined> {
  const files = new Map<string, string>()
  const { promise, resolve } = Promise.withResolvers<boolean>()
  let unpacked = 0
  const parser = new Parser({
    strict: true,
    onReadEntry: (entry) => {
      unpacked += entry.size
      if (unpacked > LARGEST_CONTENT) {
        parser.abort(new HarnessError('The package unpacks to more than a plugin may have', OA_PLUGIN_DOWNLOAD_TOO_LARGE))
        return
      }
      const path = pathInPackage(entry)
      const isWanted = entry.type === 'File' && isReadFile(path) && entry.size <= LARGEST_READ_FILE && !files.has(path)
      if (!isWanted) {
        entry.resume()
        return
      }
      const parts: Buffer[] = []
      entry.on('data', (part: Buffer) => { parts.push(part) })
      entry.on('end', () => { files.set(path, Buffer.concat(parts).toString('utf8')) })
    },
  })
  parser.on('end', () => { resolve(true) })
  // Anything that is no archive ends here.
  parser.on('error', () => { resolve(false) })
  parser.on('abort', () => { resolve(false) })
  parser.end(Buffer.from(archive))
  return await promise ? files : undefined
}

/**
 * The icon a manifest declares, its drawing read.
 * @param manifest - the package.json.
 * @param read - gives a file of the package, undefined when it has none of that name.
 * @returns the icon; undefined when none is declared or its drawing cannot be used.
 */
export function iconOf(manifest: PluginManifest, read: (path: string) => string | undefined): DeclaredIcon | undefined {
  const { icon } = manifest.openatelier
  const file = glyphFileOf(manifest)
  if (icon === undefined || file === undefined) return icon
  const glyph = readDrawing(read(file) ?? '')
  return glyph === undefined ? undefined : { ...icon, glyph }
}

/**
 * Look into a package file.
 * @param archive - its bytes.
 * @returns what it holds; undefined when it is no archive or no OpenAtelier plugin.
 */
export async function readPackage(archive: Uint8Array): Promise<PackageContent | undefined> {
  const files = await describingFiles(archive)
  const manifest = readManifest(files?.get('package.json') ?? '')
  if (files === undefined || manifest === undefined) return undefined
  const icon = iconOf(manifest, path => files.get(path))
  return { manifest, ...icon === undefined ? {} : { icon } }
}
