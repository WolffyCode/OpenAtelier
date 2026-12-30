/**
 * A killed daemon leaves some 50 MB in /tmp to the next start in the same data root. A disposable data root never starts
 * again, and only its lock file knows the place.
 */
import { closeSync, constants, existsSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const exclusive = 0x20 // O_EXLOCK of Darwin

/** Throws while a daemon of this data root still runs. Call it before removing the data root. */
export function removeLeftover(dataRoot: string) {
  const file = join(dataRoot, 'paseo.lock')
  if (!existsSync(file)) return
  const lock = openSync(file, constants.O_RDONLY | exclusive | constants.O_NONBLOCK)
  try {
    const contents = readFileSync(lock, 'utf8')
    const directory: unknown = contents && JSON.parse(contents).stage?.directory
    if (typeof directory === 'string' && /^\/tmp\/oa-paseo-\w+$/.test(directory)) rmSync(directory, { recursive: true, force: true })
  } finally { closeSync(lock) }
}

// Other packages run it in a separate Node process, without importing across package boundaries.
if (import.meta.main) removeLeftover(process.argv[2]!)
