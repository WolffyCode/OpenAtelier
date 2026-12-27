import { lstatSync, readdirSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const homeName = /^c-([1-9]\d{0,9})-[A-Za-z0-9]{6}$/u
const publication = /^oa-backend-([1-9]\d{0,9})-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/u

/** @param home The command's private directory.
 * @returns A short socket directory paired with this home, including the owning backend PID.
 */
export function shortDirectory(home: string): string {
  return join(tmpdir(), 'oa-' + basename(home))
}

function gone(pid: number) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ESRCH'
  }
}

function ownedDirectory(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  return info?.isDirectory() && info.uid === process.getuid?.()
}

/** @param run Exclusively bound control directory. Each short path is removed before its identifying home. */
export function cleanLeftovers(run: string): void {
  for (const name of readdirSync(run)) {
    const path = join(run, name)
    const id = homeName.exec(name)?.[1]
    if (id && gone(Number(id)) && ownedDirectory(path)) {
      const temporary = shortDirectory(path)
      if (ownedDirectory(temporary)) rmSync(temporary, { recursive: true })
      rmSync(path, { recursive: true })
      continue
    }
    const writer = publication.exec(name)?.[1]
    if (!writer || !gone(Number(writer))) continue
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (info?.isFile() && info.uid === process.getuid?.()) unlinkSync(path)
  }
}
