/** What a copy keeps, with the Mac's own program and with Node's calls for other systems. */
import { execFileSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyItem, type CopyProgress } from '../src/host/copy.ts'

const IS_MAC = process.platform === 'darwin'
const FINDER_COMMENT = 'com.apple.metadata:kMDItemFinderComment'
let base: string
const at = (...names: string[]): string => join(base, ...names)

beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'oa-copy-')) })
afterEach(() => {
  if (IS_MAC) execFileSync('/usr/bin/chflags', ['-R', 'nouchg', base])
  rmSync(base, { recursive: true, force: true })
})

async function copied(from: string, to: string, platform?: NodeJS.Platform): Promise<CopyProgress | undefined> {
  let last: CopyProgress | undefined
  for await (const progress of copyItem(from, to, new AbortController().signal, platform)) last = progress
  return last
}

describe.each(IS_MAC ? ['darwin', 'linux'] as const : ['linux'] as const)('copying as on %s', (platform) => {
  it('keeps links, rights and times, and counts every item', async () => {
    mkdirSync(at('-src', 'lib'), { recursive: true })
    writeFileSync(at('-src', 'run\nme.sh'), 'echo')
    writeFileSync(at('-src', 'lib', 'a'), 'a')
    symlinkSync('../nowhere', at('-src', 'lib', 'link'))
    chmodSync(at('-src', 'run\nme.sh'), 0o755)
    utimesSync(at('-src', 'lib', 'a'), 1_000_000, 1_000_000)
    chmodSync(at('-src', 'lib'), 0o555)
    expect(await copied(at('-src'), at('copy'), platform)).toEqual({ done: 5, total: 5 })
    expect([readdirSync(at('copy')), readFileSync(at('copy', 'lib', 'a'), 'utf8'), readlinkSync(at('copy', 'lib', 'link'))])
      .toEqual([['lib', 'run\nme.sh'], 'a', '../nowhere'])
    expect([statSync(at('copy', 'run\nme.sh')).mode & 0o777, lstatSync(at('copy', 'lib')).mode & 0o777]).toEqual([0o755, 0o555])
    expect(statSync(at('copy', 'lib', 'a')).mtimeMs).toBe(1_000_000_000)
    for (const folder of ['-src', 'copy']) chmodSync(at(folder, 'lib'), 0o755)
  })

  it('refuses what is no file, folder or link before anything is copied', async () => {
    mkdirSync(at('src'))
    execFileSync('mkfifo', [at('src', 'pipe')])
    await expect(copied(at('src'), at('copy'), platform)).rejects.toMatchObject({ code: 'file-change/unsupported' })
    expect(readdirSync(base)).toEqual(['src'])
  })
})

describe.runIf(IS_MAC)('copying on a Mac', () => {
  it('keeps what the Finder wrote on a file and a folder, and unlocks the copy of a locked file', async () => {
    mkdirSync(at('src'))
    writeFileSync(at('src', 'a'), 'a')
    for (const path of [at('src'), at('src', 'a')]) execFileSync('/usr/bin/xattr', ['-w', FINDER_COMMENT, 'mine', path])
    execFileSync('/usr/bin/chflags', ['uchg', at('src', 'a')])
    await copied(at('src'), at('copy'))
    for (const path of [at('copy'), at('copy', 'a')]) {
      expect(execFileSync('/usr/bin/xattr', ['-p', FINDER_COMMENT, path], { encoding: 'utf8' }).trim()).toBe('mine')
    }
    writeFileSync(at('copy', 'a'), 'changed')
  })

  it.skipIf(process.getuid?.() === 0)('says why it could not go on', async () => {
    mkdirSync(at('src'))
    writeFileSync(at('src', 'secret'), 'a')
    chmodSync(at('src', 'secret'), 0o000)
    await expect(copied(at('src'), at('copy'))).rejects.toMatchObject({ code: 'file-change/no-permission' })
  })
})
