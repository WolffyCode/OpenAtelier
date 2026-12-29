import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, identity } from '@openatelier/backend-core-guard'
import { readEndpoints, Records, recover } from '../src/host/records.ts'
import { setup } from './helpers.ts'

for (const previousBoot of [true, false]) {
  test(previousBoot ? '开机前的记录只清文件' : '同一进程号启动时间不对就不动', async (t) => {
    const app = await setup()
    t.after(app.dispose)
    const shell = app.open('current')
    const target = await shell.registered
    assert.ok(target)
    const old = join(app.root, 'run', 'terminal', 'eeeeeeee.json')
    const original = identity(target.pid)
    const record = { ...identity(process.pid), started: new Date(Date.now() - 10_000).toUTCString().replace(' GMT', '') }
    const stale = { ...target, id: 'prior', started: previousBoot ? target.started : target.started - 1 }
    writeFileSync(old, JSON.stringify({ ...record, shells: [stale] }))
    if (previousBoot) utimesSync(old, 0, 0)
    await recover(app.root)
    assert.equal(existsSync(old), false)
    assert.ok(alive(original))
    assert.ok(existsSync(app.records.path))
  })
}

test('只列活着的连接，登记与 socket 同名，口令和 shell 列表不进日志', async (t) => {
  const app = await setup()
  t.after(app.dispose)
  const run = join(app.root, 'run', 'terminal')
  const token = randomUUID()
  const endpoint = { path: join(run, 'abcdef12.sock'), token, protocol: 1, version: 'test' }
  const records = await Records.open(app.root, endpoint)
  assert.equal(records.path, join(run, 'abcdef12.json'))
  assert.equal(statSync(records.path).mode & 0o777, 0o600)
  writeFileSync(join(run, 'aaaaaaaa.json'), '{')
  const dead = { ...JSON.parse(readFileSync(records.path, 'utf8')), path: join(run, 'bbbbbbbb.sock'), started: 'Tue Jan 01 00:00:00 2019' }
  writeFileSync(join(run, 'bbbbbbbb.json'), JSON.stringify(dead))
  const file = JSON.parse(readFileSync(records.path, 'utf8'))
  file.shells = [{ id: 'first' }, { id: '../other' }, null, { id: 'second' }]
  writeFileSync(records.path, JSON.stringify(file))
  const list = await readEndpoints(app.root)
  assert.equal(list.length, 1)
  const [entry] = list
  assert.deepEqual(entry?.ids, ['first', 'second'])
  assert.ok(entry?.token === token && entry.path === endpoint.path && !('shells' in entry))
  assert.ok(!readFileSync(join(app.root, 'logs', 'terminal.log'), 'utf8').includes(token))
  assert.ok(existsSync(join(run, 'bbbbbbbb.json')))
  records.dispose()
})
