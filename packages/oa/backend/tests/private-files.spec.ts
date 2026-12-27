import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { isPrivateFile } from '../src/private-files.ts'

function folders() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'private-files-')))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const [home, work] = [join(root, 'paseo'), join(root, 'work')]
  for (const path of [join(home, 'uploads'), work]) mkdirSync(path, { recursive: true })
  for (const path of [join(home, 'config.json'), join(home, 'uploads', 'a.png'), join(work, 'main.ts')]) writeFileSync(path, '')
  return { home, work }
}

it('keeps the files of the paseo service to itself, however they are named', async () => {
  const { home, work } = folders()
  symlinkSync(join(home, 'config.json'), join(work, 'link.json'))
  const ways = [[home, 'config.json'], [work, '../paseo/config.json'], [work, 'link.json'], [join(home, 'uploads'), '../config.json'], [home, 'uploads']] as const
  for (const [cwd, path] of ways) expect(await isPrivateFile(home, cwd, path), path).toBe(true)
})

it('lets the content of the user be read, and everything outside', async () => {
  const { home, work } = folders()
  const ways = [[home, 'uploads/a.png'], [join(home, 'uploads'), 'a.png'], [work, 'main.ts'], [work, '../paseo-notes.md'], [work, 'not-there.ts']] as const
  for (const [cwd, path] of ways) expect(await isPrivateFile(home, cwd, path), path).toBe(false)
})
