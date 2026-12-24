/** The user's sources, in one private file, over those the application comes with. @module */
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { MARKET_KINDS } from '../types.ts'
import { OA_AGENT_MARKET_DAMAGED } from './failures.ts'

const source = z.strictObject({
  id: z.string().min(1), url: z.string().min(1), kinds: z.array(z.enum(MARKET_KINDS)).min(1), isOn: z.boolean(),
  /** What the user calls it; one of the application has a name of its own. */
  name: z.string().min(1).exactOptional(),
})
const content = z.strictObject({ formatVersion: z.literal(1), sources: z.array(source) })

/** A source as it is stored. */
export type StoredSource = z.output<typeof source>

/** The file; its one writer is the Host that opened it. */
export class SourceStore {
  private tail: Promise<unknown> = Promise.resolve()

  private constructor(private readonly path: string, private current: readonly StoredSource[]) {}

  /**
   * @param path - the file.
   * @param usual - the sources until the user changes them.
   * @returns the sources.
   * @throws `OA_AGENT_MARKET_DAMAGED` when it cannot be read; it is not written over then.
   */
  static async open(path: string, usual: readonly StoredSource[]): Promise<SourceStore> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      return new SourceStore(path, usual)
    }
    try {
      return new SourceStore(path, content.parse(JSON.parse(text)).sources)
    } catch (error) {
      throw new HarnessError(`${path} cannot be read`, OA_AGENT_MARKET_DAMAGED, { cause: error })
    }
  }

  /** The sources in the user's order. */
  get sources(): readonly StoredSource[] {
    return this.current
  }

  /** @param edit - gives the new sources. @returns once they are written. */
  update(edit: (sources: readonly StoredSource[]) => readonly StoredSource[]): Promise<void> {
    const written = this.tail.then(async () => {
      const next = content.parse({ formatVersion: 1, sources: edit(this.current) })
      await writeFileAtomic(this.path, JSON.stringify(next), { mode: 0o600 })
      this.current = next.sources
    })
    this.tail = written.catch(() => undefined)
    return written
  }
}
