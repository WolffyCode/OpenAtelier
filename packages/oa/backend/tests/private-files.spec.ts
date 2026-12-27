import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { isPrivateFile, namedFile } from '../src/private-files.ts'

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
  const fromHome = `~/${relative(homedir(), join(home, 'config.json'))}`
  const ways = [
    [home, 'config.json'], [work, '../paseo/config.json'], [work, 'link.json'], [join(home, 'uploads'), '../config.json'], [home, 'uploads'],
    ['/', fromHome], [work, fromHome], [` ${home} `, 'config.json'], [`\n~/${relative(homedir(), home)}\t`, 'config.json'],
    [work, join(home, 'config.json')],
  ] as const
  for (const [cwd, path] of ways) expect(await isPrivateFile(home, namedFile(cwd, path).path), `${cwd} ${path}`).toBe(true)
})

it('lets the content of the user be read, and everything outside', async () => {
  const { home, work } = folders()
  const ways = [[home, 'uploads/a.png'], [join(home, 'uploads'), 'a.png'], [work, 'main.ts'], [work, '../paseo-notes.md'], [work, 'not-there.ts']] as const
  for (const [cwd, path] of ways) expect(await isPrivateFile(home, namedFile(cwd, path).path), `${cwd} ${path}`).toBe(false)
})

it('names the file as Paseo does, so that it cannot read another one', () => {
  expect(namedFile(' /work ', 'a.ts')).toEqual({ cwd: '/work', path: '/work/a.ts' })
  expect(namedFile('/work', ' a.ts ')).toEqual({ cwd: '/work', path: '/work/ a.ts ' })
  expect(namedFile('~', '~/a.ts')).toEqual({ cwd: homedir(), path: join(homedir(), 'a.ts') })
  expect(namedFile('/work', '~a.ts')).toEqual({ cwd: '/work', path: '/work/~a.ts' })
  expect(namedFile(' ', 'a.ts').cwd).toBe('')
})
