import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { alive } from './process.ts'
import type { Address } from './types.ts'

function readOwner(file: string, expectedPath: string): Address | null {
  const text = readFileSync(file, 'utf8')
  try {
    const value = JSON.parse(text)
    if (value?.path !== expectedPath || typeof value.started !== 'string') return null
    if (!Number.isSafeInteger(value.pid) || value.pid <= 0) return null
    return value
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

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

  private reapCandidates() {
    const run = dirname(this.directory)
    for (const name of readdirSync(run)) {
      if (!/^[a-f0-9]{8}\.sock\.pending$/.test(name)) continue
      const directory = join(run, name)
      const path = join(run, name.slice(0, -'.pending'.length))
      try {
        const address = readOwner(join(directory, basename(path)), path)
        if (address && alive(address)) continue
        if (address) rmSync(path, { force: true })
        rmSync(directory, { recursive: true, force: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }

  acquire(): Address | undefined {
    this.reapCandidates()
    mkdirSync(this.candidate, { mode: 0o700, recursive: true })
    const file = join(this.candidate, basename(this.self.path))
    writeFileSync(file + '.tmp', JSON.stringify(this.self), { mode: 0o600 })
    renameSync(file + '.tmp', file)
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
        const file = join(this.directory, name)
        const owner = readOwner(file, join(dirname(this.directory), name))
        if (owner && alive(owner)) return owner
        rmSync(file, { force: true })
        if (!owner) continue
        rmSync(owner.path, { force: true })
        rmSync(owner.path + '.pending', { recursive: true, force: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }

  holds(address: Address) { return existsSync(this.entry(address)) }

  transfer(next: Address) {
    const path = this.entry(next)
    renameSync(join(next.path + '.pending', basename(path)), path)
    this.release(this.self)
  }

  release(owner: Address) { rmSync(this.entry(owner), { force: true }) }
  discard() { rmSync(this.candidate, { force: true, recursive: true }) }
}
