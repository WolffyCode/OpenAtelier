import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PluginId } from '@openatelier/agent-contracts/extensions'
import { expect, it, type TestContext } from 'vitest'
import { PluginCopies } from '../src/plugin-copies.ts'

const id = brandString<PluginId>('one')

function setup({ onTestFinished }: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-copies-')))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  const source = join(root, 'kit')
  const store = join(root, 'copies')
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(source, path)), { recursive: true })
    writeFileSync(join(source, path), content)
  }
  write('dist/index.js', 'import "./deep.js"')
  write('dist/deep.js', 'one')
  const copies = new PluginCopies(store)
  return { root, source, store, write, copies, print: () => copies.staged(source, ({ fingerprint }) => Promise.resolve(fingerprint)) }
}

it('tells every change of a package apart, and leaves its history out', async (context) => {
  const { source, write, print } = setup(context)
  const seen = [await print()]
  write('.git/HEAD', 'main')
  expect(await print()).toBe(seen[0])
  // A file nothing names, a program that takes the place of another, and one that only becomes a program.
  write('dist/deep.js', 'two')
  seen.push(await print())
  write('bin/git', '#!/bin/sh')
  seen.push(await print())
  chmodSync(join(source, 'bin/git'), 0o755)
  seen.push(await print())
  symlinkSync('index.js', join(source, 'dist/main.js'))
  seen.push(await print())
  expect(new Set(seen).size).toBe(5)
})

it('keeps the copy the user agreed to whatever becomes of its source, and removes the others only when asked', async (context) => {
  const { source, store, write, copies } = setup(context)
  chmodSync(join(source, 'dist/index.js'), 0o755)
  const keep = () => copies.staged(source, async (copy) => {
    await copies.keep(copy, id)
    return { id, path: source, fingerprint: copy.fingerprint }
  })
  const first = await keep()
  const kept = join(copies.directoryOf(first), 'dist/index.js')
  expect([statSync(kept).mode & 0o111, statSync(store).mode & 0o077]).toEqual([0o111, 0])
  expect(await copies.isOutdated(first)).toBe(false)
  write('dist/index.js', 'changed')
  expect([await copies.isOutdated(first), readFileSync(kept, 'utf8')]).toEqual([true, 'import "./deep.js"'])
  const second = await keep()
  // An agent that runs may still use the first.
  expect([existsSync(kept), await copies.isOutdated(second)]).toEqual([true, false])
  // The same content again leaves what an agent may run right now in place.
  write('dist/index.js', 'import "./deep.js"')
  writeFileSync(join(copies.directoryOf(first), 'log'), 'written by a hook')
  await Promise.all([keep(), keep()])
  expect(existsSync(join(copies.directoryOf(first), 'log'))).toBe(true)
  mkdirSync(join(store, '.new-left'))
  mkdirSync(join(store, 'removed/abc'), { recursive: true })
  const day = 24 * 60 * 60 * 1000
  await copies.clean([second])
  expect(readdirSync(store).toSorted()).toEqual([id, 'removed'].toSorted())
  expect(existsSync(kept)).toBe(true)
  // Agreed to again in the meantime, a copy is not one of those to go.
  await copies.clean([first, second], Date.now() + 2 * day)
  await copies.clean([second], Date.now() + 4 * day)
  expect([readdirSync(store), existsSync(kept)]).toEqual([[id], true])
  await copies.clean([second], Date.now() + 6 * day)
  expect([readdirSync(join(store, id)), existsSync(copies.directoryOf(second))]).toEqual([[second.fingerprint], true])
  rmSync(source, { recursive: true })
  expect(await copies.isOutdated(second)).toBe(false)
  await new PluginCopies(join(store, 'none')).clean([])
})

it('refuses links that leave the package, and packages too large to look through, and leaves nothing behind', async (context) => {
  const { root, source, store, write, print } = setup(context)
  writeFileSync(join(root, 'outside.sh'), 'x')
  for (const target of ['../outside.sh', join(source, 'dist/deep.js'), 'gone.js', '..']) {
    symlinkSync(target, join(source, 'link'))
    await expect(print()).rejects.toThrow('link is a link to nothing in the directory')
    rmSync(join(source, 'link'))
  }
  write('large.bin', '')
  truncateSync(join(source, 'large.bin'), 201 * 1024 * 1024)
  await expect(print()).rejects.toThrow('more than 200 MB')
  expect(readdirSync(store)).toEqual([])
})
