import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { alive } from '@openatelier/backend-core-guard'
import { readEndpoints } from '../src/host/records.ts'
import { Connection } from '../src/link/connection.ts'
import { terminalProtocol } from '../src/protocol.ts'
import { linkFixture, until } from './link-fixture.ts'
import { program } from './link-worker.ts'
import { palette } from './screen-helpers.ts'

async function previous(app: Awaited<ReturnType<typeof linkFixture>>, protocol: number) {
  const version = `${protocol}-previous`
  const worker = await app.control.start('terminal:' + version, {
    ...program(app.root, version), program: join(import.meta.dirname, 'link-protocol-worker.ts'), args: [version, String(protocol)],
  })
  const endpoint = (await readEndpoints(app.root)).find(entry => entry.version === version)!
  assert.equal(endpoint.protocol, protocol)
  const link = new Connection(endpoint, ['old'], palette, () => {}, error => assert.fail(String(error)))
  try {
    await link.request({ type: 'create', options: app.options('old'), full: false })
    const shell = await app.shell('old')
    return { worker, shell, version }
  } finally { link.dispose() }
}

const current = `${terminalProtocol}-current`

test('身份相同直接复用，前一版只留已有终端，最后一个结束才退出', async (t) => {
  const app = await linkFixture(t)
  const { worker, shell } = await previous(app, terminalProtocol - 1)
  const first = await app.open(current, ['old', 'new'])
  await until(() => first.has('old'))
  const owner = await app.control.get('terminal:' + current)
  first.dispose()
  const link = await app.open(current, ['old', 'new'])
  await until(() => link.getSnapshot().some(item => item.id === 'old'))
  assert.deepEqual(await app.control.get('terminal:' + current), owner)
  await link.create(app.options('new'))
  const neighbor = await app.shell('new')
  const records = await readEndpoints(app.root)
  assert.deepEqual(records.find(record => record.pid === worker.pid)?.ids, ['old'])
  assert.deepEqual(records.find(record => record.pid === owner?.pid)?.ids, ['new'])
  const view = await link.attach('old', () => {})
  await view.input({ type: 'text', text: 'print $$ > result\r' })
  await until(() => app.result('old') === String(shell.pid))
  await view.input({ type: 'text', text: 'exit\r' })
  await view.done
  await app.save(['new'])
  await until(() => !alive(worker))
  assert.ok(!alive(shell) && alive(neighbor))
  assert.deepEqual(await app.control.get('terminal:' + current), owner)
})

for (const delta of [-2, -3, 1]) {
  test(`协议相差 ${delta}，仅关闭过旧进程，不影响其他终端`, async (t) => {
    const app = await linkFixture(t)
    const { worker, shell } = await previous(app, terminalProtocol + delta)
    const link = await app.open(current, ['old', 'new'])
    await link.create(app.options('new'))
    assert.deepEqual(link.getSnapshot().map(item => item.id), ['new'])
    await until(() => app.errors.some(error => String(error).includes(delta > 0 ? '更新' : '过旧')))
    if (delta < 0) await until(() => !alive(worker))
    assert.equal(alive(worker), delta > 0)
    assert.equal(alive(shell), delta > 0)
    assert.ok(alive(await app.shell('new')))
  })
}
