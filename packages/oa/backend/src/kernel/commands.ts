/**
 * Where a command is that the daemon does not find by itself. Each stands as a small program in a directory of the daemon's
 * own that comes first in its search path, so a change holds from the next start of an agent on, and the daemon goes on.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

const directoryMode = 0o700
const programMode = 0o700
const commandName = /^[a-z][a-z0-9-]*$/

/** Name the directory that comes first in the daemon's search path.
 * @param home Private daemon directory.
 * @returns The directory.
 */
export function commandDirectory(home: string): string {
  return join(home, 'oa-bin')
}

function currentProgram(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Say where a command is, or have the daemon look for it itself again.
 * @param home Private daemon directory, which is there.
 * @param name What the daemon calls it.
 * @param path Its absolute path; undefined to look for it.
 */
export function placeCommand(home: string, name: string, path: string | undefined): void {
  if (!commandName.test(name) || path !== undefined && !isAbsolute(path)) {
    throw /* plain-error: A path that is not checked would be run. */ new TypeError('A command needs a plain name and an absolute path')
  }
  const file = join(commandDirectory(home), name)
  if (path === undefined) {
    rmSync(file, { force: true })
    return
  }
  const program = `#!/bin/sh\nexec '${path.replaceAll("'", String.raw`'\''`)}' "$@"\n`
  if (currentProgram(file) === program) return
  mkdirSync(commandDirectory(home), { recursive: true, mode: directoryMode })
  const next = `${file}.next`
  writeFileSync(next, program, { mode: programMode })
  chmodSync(next, programMode)
  renameSync(next, file)
}
