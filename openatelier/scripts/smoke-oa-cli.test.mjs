import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { verifyOaCli } from './smoke-oa-cli.mjs'

test('missing production dependencies, truncated releases and duplicate servers fail the desktop check', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'cli-pack-'))
  context.after(() => { rmSync(root, { recursive: true, force: true }) })
  const modules = join(root, 'node_modules')
  const oa = join(modules, '@openatelier/oa-cli')
  const source = createRequire(new URL('../../packages/oa/oa-cli/package.json', import.meta.url))
  const official = dirname(source.resolve('@getpaseo/cli/package.json'))
  const cli = join(modules, '@getpaseo/cli')
  const server = join(modules, '@getpaseo/server')
  const version = source('@getpaseo/cli/package.json').version
  mkdirSync(join(oa, 'lib/types'), { recursive: true })
  writeFileSync(join(oa, 'lib/types/bin.js'), '')
  writeFileSync(join(oa, 'package.json'), JSON.stringify({ dependencies: { '@getpaseo/cli': version } }))
  mkdirSync(server, { recursive: true })
  writeFileSync(join(server, 'package.json'), JSON.stringify({ version }))
  assert.throws(() => verifyOaCli(root))
  cpSync(official, cli, { recursive: true })
  assert.equal(verifyOaCli(root), join(oa, 'lib/types/bin.js'))
  const extra = join(oa, 'node_modules/@getpaseo/server')
  cpSync(server, extra, { recursive: true })
  assert.throws(() => verifyOaCli(root), /exactly one/u)
  renameSync(extra, join(root, 'extra'))
  const chunks = join(cli, 'dist/chunks')
  for (const file of [join(cli, 'LICENSE'), join(chunks, readdirSync(chunks)[0]), join(cli, 'package.json')]) {
    const held = join(root, 'held')
    renameSync(file, held)
    assert.throws(() => verifyOaCli(root))
    renameSync(held, file)
  }
})
