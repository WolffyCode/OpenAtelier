import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginFeed } from '@openatelier/contracts-backend'
import { pageApi } from '../src/page.ts'

function service(name: string) {
  return {
    async invoke(...args: unknown[]) {
      assert.deepEqual(args, ['oa:app.quit', {}])
      return name
    },
    subscribe(...args: unknown[]) {
      assert.deepEqual(args, ['oa:app.update', { scope: 'all' }])
      const stream = new PluginFeed<string>(() => {})
      stream.push(name)
      return stream
    },
  }
}

test('the shell keeps a page-only API across disconnect and replacement of the backend', async () => {
  let current: ReturnType<typeof service> | undefined = service('first')
  const { invoke, subscribe } = pageApi(() => current)
  async function check(name: string) {
    assert.equal(await invoke('oa:app.quit', {}), name)
    const stream = subscribe('oa:app.update', { scope: 'all' })
    assert.equal((await stream[Symbol.asyncIterator]().next()).value, name)
    await stream.release()
  }
  await check('first')
  current = undefined
  await assert.rejects(invoke('oa:app.quit', {}), { code: 'oa:error.offline' })
  assert.throws(() => subscribe('oa:app.update'), { code: 'oa:error.offline' })
  current = service('second')
  await check('second')
})
