import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { temporary } from './helpers.ts'
import { localWorker, type Launch } from '../src/index.ts'
import { verifyNode } from '../src/launch.ts'
import { Supervisor } from '../src/supervisor.ts'

test('only the installed private service can use this exact build of Node', async (t) => {
  const { root, env } = temporary()
  t.after(() => rmSync(root, { recursive: true }))
  const version = '1+fixture'
  const parent = join(root, 'run/server-app', createHash('sha256').update(version).digest('hex'))
  const worker = 'packages/oa/paseo-service/runtime/lib/worker.js'
  const program = join(parent, worker)
  const node = join(parent, 'node')
  const installed = { file: join(root, 'release.json'), content: JSON.stringify({ version: '1', build: 'fixture' }) }
  for (const folder of [root, parent]) {
    for (const path of [worker, 'packages/oa/backend-core/guard/lib/worker.js']) {
      mkdirSync(dirname(join(folder, path)), { recursive: true, mode: 0o700 })
      writeFileSync(join(folder, path), 'export function start() {}')
    }
    writeFileSync(join(folder, 'release.json'), installed.content)
  }
  const spec = { program, node, env, args: [], input: null }
  const config: Launch = { root, version, installed, backend: { program, env, args: [], input: null } }
  const supervisor = new Supervisor(config, '')
  const reject = async (path: string) => {
    await assert.rejects(supervisor.start('paseo', { ...spec, node: path }), /Node/)
  }
  await reject(process.execPath)
  await reject(join(root, 'node'))
  await assert.rejects(localWorker(root).start(spec), /Node/)
  symlinkSync(process.execPath, node)
  await reject(node)
  rmSync(node)
  writeFileSync(node, 'untrusted', { mode: 0o700 })
  await reject(node)
  copyFileSync(process.execPath, node)
  assert.doesNotThrow(() => verifyNode(config, 'paseo', node, program))
  await assert.rejects(supervisor.start('terminal', spec), /Node/)
  await assert.rejects(supervisor.start('paseo', { ...spec, program: join(root, worker) }), /Node/)
  assert.throws(() => verifyNode({ ...config, version: '2+other' }, 'paseo', node, program))
  writeFileSync(program, 'other')
  await reject(node)
})
