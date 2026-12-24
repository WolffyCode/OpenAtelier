/** What the Host keeps about installed plugins and added lists, in one private file. @module */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { OA_PLUGIN_RECORDS_DAMAGED } from './error-codes.ts'

const installation = z.strictObject({
  origin: z.enum(['official', 'personal', 'folder']),
  /** The list it was installed from; its updates come from there alone. */
  list: z.string().optional(),
  /** The package in use, to put back when a newer one fails, or the folder. */
  spec: z.string(),
  installedAt: z.number(),
  problem: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('broken'), message: z.string() }),
    z.strictObject({ kind: z.literal('incompatible') }),
    z.strictObject({ kind: z.literal('restart') }),
  ]).optional(),
})
const content = z.strictObject({
  formatVersion: z.literal(1),
  installed: z.record(z.string(), installation),
  lists: z.array(z.string()),
})

/** How a plugin came here. */
export type Installation = z.output<typeof installation>
type Content = z.output<typeof content>

/** The file; its one writer is the Host that opened it. */
export class PluginRecords {
  private tail: Promise<unknown> = Promise.resolve()

  private constructor(private readonly path: string, private current: Content) {}

  /**
   * @param path - the file.
   * @returns what it holds, nothing at first.
   * @throws `OA_PLUGIN_RECORDS_DAMAGED` when it cannot be read; it is not written over then.
   */
  static async open(path: string): Promise<PluginRecords> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      return new PluginRecords(path, { formatVersion: 1, installed: {}, lists: [] })
    }
    try {
      return new PluginRecords(path, content.parse(JSON.parse(text)))
    } catch (error) {
      throw new HarnessError(`${path} cannot be read`, OA_PLUGIN_RECORDS_DAMAGED, { cause: error })
    }
  }

  /** The addresses of the added lists, in the order they were added. */
  get lists(): readonly string[] {
    return this.current.lists
  }

  /** How a plugin came here. @param id - its package name. @returns the record; undefined for one installed by other means. */
  of(id: string): Installation | undefined {
    return Object.hasOwn(this.current.installed, id) ? this.current.installed[id] : undefined
  }

  /** @returns every recorded plugin. */
  ids(): readonly string[] {
    return Object.keys(this.current.installed)
  }

  /**
   * Keep how a plugin came here, or forget it.
   * @param id - its package name.
   * @param next - the record; undefined to forget it.
   * @returns once it is written.
   */
  set(id: string, next: Installation | undefined): Promise<void> {
    return this.write(({ installed, ...rest }) => {
      const { [id]: _before, ...others } = installed
      return { ...rest, installed: next === undefined ? others : { ...others, [id]: next } }
    })
  }

  /** @param lists - the added lists. @returns once they are written. */
  setLists(lists: readonly string[]): Promise<void> {
    return this.write(before => ({ ...before, lists: [...lists] }))
  }

  private write(change: (before: Content) => Content): Promise<void> {
    const written = this.tail.then(async () => {
      const next = content.parse(change(this.current))
      await writeFileAtomic(this.path, JSON.stringify(next), { mode: 0o600 })
      this.current = next
    })
    this.tail = written.catch(() => undefined)
    return written
  }
}
