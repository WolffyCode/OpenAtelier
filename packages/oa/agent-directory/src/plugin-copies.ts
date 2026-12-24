/** The Host's own copies of the agent plugins and skills the user agreed to, which are all an agent ever loads. */
import { createHash, randomUUID } from 'node:crypto'
import {
  constants, copyFile, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, rmdir, stat, symlink, writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import type { PluginId } from '@openatelier/agent-contracts/extensions'
import { UnusablePackage } from './plugin-package.ts'

const maxFiles = 20_000
const maxBytes = 200 * 1024 * 1024
const filesAtOnce = 32
const directoryMode = 0o700
/** The history of a clone is no part of a plugin, and changes with every fetch. */
const history = '.git'
const unfinished = '.new-'
/** Beside a copy nothing refers to, since the Host first found it so. */
const unusedMark = 'unused'
const unusedMs = 24 * 60 * 60 * 1000

interface Entry {
  readonly path: string
  readonly kind: 'file' | 'link'
  readonly isProgram: boolean
  readonly size: number
  readonly changedAt: number
}

/** A plugin as far as its copy goes. `path` is where it was added from, unless a market fetched it. */
export interface Kept { readonly id: PluginId; readonly path?: string; readonly folder?: string; readonly fingerprint: string }

/** A copy that is not kept yet. */
export interface Staged { readonly directory: string; readonly fingerprint: string }

/** Lists the files of a package, in an order of its own, without following a link. */
async function entriesOf(root: string): Promise<Entry[]> {
  const found: Entry[] = []
  const pending = ['']
  let bytes = 0
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    for (const child of await readdir(join(root, directory), { withFileTypes: true })) {
      const path = join(directory, child.name)
      if (path === history) continue
      if (child.isDirectory()) {
        pending.push(path)
        continue
      }
      if (!child.isFile() && !child.isSymbolicLink()) throw new UnusablePackage(`${path} is no ordinary file`)
      const { mode, size, mtimeMs } = await lstat(join(root, path))
      bytes += size
      found.push({ path, kind: child.isFile() ? 'file' : 'link', isProgram: (mode & constants.S_IXUSR) !== 0, size, changedAt: mtimeMs })
      if (found.length > maxFiles) throw new UnusablePackage(`There are more than ${String(maxFiles)} files`, 'too-large')
      if (bytes > maxBytes) throw new UnusablePackage(`There are more than ${String(maxBytes / 1024 / 1024)} MB`, 'too-large')
    }
  }
  return found.sort((a, b) => (a.path < b.path ? -1 : 1))
}

async function inBatches<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let start = 0; start < items.length; start += filesAtOnce) {
    results.push(...await Promise.all(items.slice(start, start + filesAtOnce).map(work)))
  }
  return results
}

async function fingerprintOf(root: string, entries: readonly Entry[]): Promise<string> {
  const lines = await inBatches(entries, async ({ path, kind, isProgram }) => {
    if (kind === 'link') return JSON.stringify([path, kind, await readlink(join(root, path))])
    const content = createHash('sha256').update(await readFile(join(root, path))).digest('hex')
    return JSON.stringify([path, isProgram, content])
  })
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

async function copyTo(root: string, target: string, entries: readonly Entry[]): Promise<void> {
  for (const directory of new Set(['', ...entries.map(({ path }) => dirname(path))])) {
    await mkdir(join(target, directory), { recursive: true, mode: directoryMode })
  }
  await inBatches(entries, async ({ path, kind }) => {
    if (kind === 'link') await symlink(await readlink(join(root, path)), join(target, path))
    else await copyFile(join(root, path), join(target, path), constants.COPYFILE_FICLONE)
  })
}

/** What a link of the copy names must be in the copy, since anything else could change behind the user's back. */
async function checkLinks(root: string, entries: readonly Entry[]): Promise<void> {
  const top = await realpath(root)
  for (const { path } of entries.filter(({ kind }) => kind === 'link')) {
    const target = await realpath(join(root, path)).catch(() => undefined)
    if (target === undefined || !target.startsWith(top + sep)) throw new UnusablePackage(`${path} is a link to nothing in the directory`)
  }
}

/** Copies directories into a private one, and compares them with what they were copied from. */
class Copies {
  /** The fingerprint of a source by what its files looked like, so one that looks the same is not read again. */
  private readonly sources = new Map<string, { readonly look: string; readonly fingerprint: string }>()

  /** @param root The private directory, which need not exist. */
  constructor(protected readonly root: string) {}

  /** Copies a source and gives the copy away for as long as it is looked at, unless it is kept meanwhile.
   * @param source Real path of the directory the user chose.
   * @param use Looks at the copy.
   * @returns What `use` gave back.
   * @throws When the directory cannot be copied as a whole. The message says why, for the user.
   */
  async staged<T>(source: string, use: (copy: Staged) => Promise<T>): Promise<T> {
    const place = join(this.root, unfinished + randomUUID())
    const directory = join(place, basename(source))
    try {
      await copyTo(source, directory, await entriesOf(source))
      const entries = await entriesOf(directory)
      await checkLinks(directory, entries)
      return await use({ directory, fingerprint: await fingerprintOf(directory, entries) })
    } finally { await rm(place, { recursive: true, force: true }) }
  }

  /** @param kept A copy, and where it was made from.
   * @returns Whether the directory it came from holds something else now. One that is gone or cannot be copied does not.
   */
  async isOutdated({ path, fingerprint }: { readonly path?: string; readonly fingerprint: string }): Promise<boolean> {
    if (path === undefined) return false
    try {
      const entries = await entriesOf(path)
      const look = JSON.stringify(entries)
      if (this.sources.get(path)?.look !== look) this.sources.set(path, { look, fingerprint: await fingerprintOf(path, entries) })
      return this.sources.get(path)?.fingerprint !== fingerprint
    } catch {
      // The copy still works, and nothing newer could be taken over.
      return false
    }
  }
}

/** Owns one private directory with a copy per plugin and content. */
export class PluginCopies extends Copies {
  /** @param plugin A plugin the user agreed to.
   * @returns Where its copy is. It has the name of the source, after which agents call a plugin that has no name.
   */
  directoryOf({ id, path = '', folder = basename(path), fingerprint }: Kept): string {
    return join(this.root, id, fingerprint, folder)
  }

  /** @param copy A staged copy.
   * @param id The plugin it is of. Agents that run keep an earlier copy, and the same content is not put in place twice.
   */
  async keep(copy: Staged, id: PluginId): Promise<void> {
    const place = join(this.root, id, copy.fingerprint)
    await mkdir(dirname(place), { recursive: true, mode: directoryMode })
    try {
      await rename(dirname(copy.directory), place)
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      if (code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error
    }
  }

  /** Removes copies nothing refers to, once they were found so a day before: agents outlive the Host for a while, and one
   * may still use an earlier copy.
   * @param plugins Everything the user agreed to.
   * @param now The time, in milliseconds.
   */
  async clean(plugins: readonly Kept[], now = Date.now()): Promise<void> {
    const kept = new Set(plugins.map(({ id, fingerprint }) => join(id, fingerprint)))
    for (const id of await readdir(this.root).catch(() => [])) {
      if (id.startsWith(unfinished)) {
        await rm(join(this.root, id), { recursive: true, force: true })
        continue
      }
      for (const copy of await readdir(join(this.root, id))) {
        await this.retire(join(this.root, id, copy), kept.has(join(id, copy)), now)
      }
      // Not empty while a copy is left.
      if ((await readdir(join(this.root, id))).length === 0) await rmdir(join(this.root, id))
    }
  }

  private async retire(place: string, isKept: boolean, now: number): Promise<void> {
    const mark = join(place, unusedMark)
    if (isKept) {
      await rm(mark, { force: true })
      return
    }
    const marked = await stat(mark).catch(() => undefined)
    if (!marked) await writeFile(mark, '')
    else if (now - marked.mtimeMs > unusedMs) await rm(place, { recursive: true, force: true })
  }
}

/** A name a directory can have on every system. */
const folderName = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,62}[\p{L}\p{N}_-]$|^[\p{L}\p{N}]$/u

/** Owns one private directory with a copy per skill, called what the skill is called. */
export class SkillCopies extends Copies {
  /** @param name Name of a skill that was kept.
   * @returns Where its copy is.
   */
  directoryOf(name: string): string {
    return join(this.root, name)
  }

  /** Puts a copy in the place of the one there is, if any.
   * @param copy A staged copy.
   * @param name The skill's name.
   * @throws When no directory can be called so.
   */
  async keep(copy: Staged, name: string): Promise<void> {
    if (!folderName.test(name)) throw new UnusablePackage(`No directory can be called ${name}`)
    const place = this.directoryOf(name)
    const former = join(this.root, unfinished + randomUUID())
    const hasFormer = await rename(place, former).then(() => true, () => false)
    try {
      await rename(copy.directory, place)
    } catch (error) {
      if (hasFormer) await rename(former, place)
      throw error
    }
    if (hasFormer) await rm(former, { recursive: true, force: true })
  }

  /** @param name Name of the skill whose copy goes. */
  async remove(name: string): Promise<void> {
    await rm(this.directoryOf(name), { recursive: true, force: true })
  }

  /** Removes what an earlier Host left unfinished. */
  async clean(): Promise<void> {
    for (const name of await readdir(this.root).catch(() => [])) {
      if (name.startsWith(unfinished)) await rm(join(this.root, name), { recursive: true, force: true })
    }
  }
}
