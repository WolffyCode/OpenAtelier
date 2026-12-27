import assert from 'node:assert/strict'
import { test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { owners } from '@openatelier/backend-contract'
import { fixture } from './fixture.ts'

test('empty invocation shows help, never onboarding, and nested help uses oa', async (context) => {
  const { oa } = fixture(context)
  const empty = await oa([])
  assert.equal(empty.code, 0)
  assert.match(empty.stdout, /^Usage: oa /u)
  assert.match(empty.stdout, /OpenAtelier 命令行工具/u)
  for (const args of [['--help'], ['-h'], ['help']]) assert.deepEqual(await oa(args), empty)
  for (const args of [['help', 'send'], ['send', '--help'], ['agent', 'send', '-h']]) {
    assert.match((await oa(args)).stdout, /^Usage: oa (?:agent )?send /u)
  }
})

test('a missing backend never sends any command to the user daemon', { timeout: 40_000 }, async (context) => {
  const f = fixture(context)
  let connections = 0
  const home = await f.daemon('.paseo', (socket) => {
    connections++
    socket.destroy()
  })
  const pid = join(home, 'paseo.pid')
  const before = readFileSync(pid)
  const started = performance.now()
  const results = await Promise.all([...owners].map(async ([name, kind]) => {
    const args = name === 'hooks' ? ['hooks', 'fake', 'start'] : [name]
    const result = await f.oa(args)
    return { name, kind, result }
  }))
  assert.ok(performance.now() - started >= 15_000)
  for (const { name, kind, result } of results) {
    assert.equal(result.code, kind === 'local' ? 0 : 1, name)
    if (kind === 'forward' || ['daemon', 'status', 'restart', 'reload'].includes(name)) {
      assert.match(result.stderr, /OpenAtelier 没开/u, name)
    }
  }
  assert.equal(connections, 0)
  assert.deepEqual(readdirSync(home), ['paseo.pid'])
  assert.deepEqual(readFileSync(pid), before)
  await f.original(['ls'])
  assert.ok(connections > 0, 'the official CLI must be able to reach the decoy')
})

test.concurrent('a stale socket also reaches the offline deadline and yields JSON', { timeout: 25_000 }, async (context) => {
  const f = fixture(context)
  f.publish(join(f.root, 'missing'))
  const start = performance.now()
  const result = await f.oa(['ls', '--json'])
  assert.ok(performance.now() - start >= 15_000)
  assert.equal(result.code, 1)
  assert.deepEqual(JSON.parse(result.stderr), { error: { code: 'OA_OFFLINE', message: 'OpenAtelier 没开' } })
})

test('unregistered commands and target selectors never reach a live backend', async (context) => {
  const f = fixture(context)
  let hits = 0
  f.publish(await f.listen('backend', (socket) => {
    hits++
    socket.destroy()
  }))
  for (const args of [['ls', '--home', 'dir'], ['--host=blocked', 'ls'], ['agent', 'send', '--home=dir'], ['--host', 'a', 'run']]) {
    const result = await f.oa(args)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /--host.*--home/u)
  }
  assert.equal((await f.oa(['new-verb'])).code, 1)
  assert.equal(hits, 0)
})

test('the entry point never uses the working directory as a missing data root', async (context) => {
  const f = fixture(context)
  for (const OA_DATA_ROOT of ['', 'relative']) {
    const result = await f.oa(['ls', '--json'], { OA_DATA_ROOT })
    assert.equal(result.code, 1)
    assert.deepEqual(JSON.parse(result.stderr), { error: { code: 'OA_OFFLINE', message: 'OpenAtelier 没开' } })
  }
})
