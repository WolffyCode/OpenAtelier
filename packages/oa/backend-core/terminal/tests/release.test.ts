import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, identity, signal, type Identity } from '@openatelier/backend-core-guard'
import { setup } from './helpers.ts'

for (const phase of ['登记完成前', '确认身份后'] as const) {
  test(`收尾时限在${phase}到达，原操作迟到不删同名新实例`, async (t) => {
    const app = await setup()
    const adds = t.mock.method(app.records, 'add')
    const old = app.open('same')
    const id = identity(old.terminal.pid)
    const original = app.records.beginClose.bind(app.records)
    const enter = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const begin = t.mock.method(app.records, 'beginClose')
    begin.mock.mockImplementationOnce(async (name: string) => {
      const target = await original(name)
      enter.resolve()
      await resume.promise
      return target
    })
    let replacement: Identity | undefined
    const closing = old.close()
    try {
      if (phase === '确认身份后') await enter.promise
      old.release()
      const count = adds.mock.callCount()
      const entries = () => JSON.parse(readFileSync(app.records.path, 'utf8')).shells
      assert.equal(entries().length, 0)
      const next = app.open('same')
      replacement = identity(next.terminal.pid)
      const current = await next.registered
      assert.ok(current)
      mkdirSync(app.records.directory('same'), { recursive: true })
      const marker = join(app.records.directory('same'), 'new')
      writeFileSync(marker, '')
      resume.resolve()
      await closing
      old.release()
      if (alive(id)) signal(id, 'SIGHUP')
      await old.done
      assert.equal(adds.mock.callCount(), count + 1)
      assert.equal(entries().length, 1)
      assert.equal(entries()[0].pid, current.pid)
      assert.equal(existsSync(marker), true)
    } finally {
      resume.resolve()
      signal(id, 'SIGKILL')
      try { await app.dispose() } finally {
        if (replacement && alive(replacement)) signal(replacement, 'SIGKILL')
      }
    }
  })
}
