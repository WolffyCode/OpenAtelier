import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { alive } from './process.ts'
import type { Address } from './types.ts'

/** A nonempty directory cannot be replaced by a concurrent launch. Retire only the exact dead owner's entry. */
export class Lease {
  private readonly directory: string
  private readonly candidate: string
  readonly self: Address

  constructor(root: string, self: Address) {
    this.self = self
    this.directory = join(root, 'run', 'guard', 'current')
    this.candidate = self.path + '.pending'
  }

  private entry(address: Address) { return join(this.directory, basename(address.path)) }

  acquire(): Address | undefined {
    mkdirSync(this.candidate, { mode: 0o700 })
    writeFileSync(join(this.candidate, basename(this.self.path)), JSON.stringify(this.self), { mode: 0o600 })
    for (;;) {
      try {
        renameSync(this.candidate, this.directory)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
      }
      const [name] = readdirSync(this.directory)
      if (!name) continue
      try {
        const owner: Address = JSON.parse(readFileSync(join(this.directory, name), 'utf8'))
        if (alive(owner)) return owner
        this.release(owner)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }

  transfer(next: Address) {
    const path = this.entry(next)
    renameSync(join(next.path + '.pending', basename(path)), path)
    this.release(this.self)
  }

  release(owner: Address) { rmSync(this.entry(owner), { force: true }) }
  discard() { rmSync(this.candidate, { force: true, recursive: true }) }
}
