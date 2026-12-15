/** Measure the synthetic process tree independently from the runtime environment tests. */
import assert from 'node:assert/strict'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { network, runHost, verifyTraffic } from '../../../../openatelier/tests/0311/process-tree.ts'
import { supervisorEnvironment } from '../src/environment.ts'

async function exercise(context: TestContext, scenario: string) {
  const { root, env, decoy } = isolation(context)
  const capture = await network(context, root, scenario)
  const command = join(decoy, 'paseo')
  writeFileSync(command, '#!/bin/sh\nexit 1\n', { mode: 0o700, flag: 'wx' })
  const inherited = {
    ...env, PASEO_HOME: decoy, PASEO_CLI: command, PASEO_LISTEN: `127.0.0.1:${capture.settings.bait}`,
    OA_TEST_NETWORK: 'invalid', NODE_OPTIONS: '--invalid',
  }
  const clean = supervisorEnvironment(inherited, env.PASEO_HOME, 'node')
  assert.equal(clean.PASEO_HOME, env.PASEO_HOME)
  assert.equal(clean.PASEO_CLI, undefined)
  assert.equal(clean.PASEO_LISTEN, undefined)
  assert.equal(clean.OA_TEST_NETWORK, undefined)
  const host = await runHost(capture.settings, clean)
  assert.deepEqual(readdirSync(decoy), ['paseo'])
  const evidence = capture.read()
  return { host, evidence }
}

test('a complete tree covers each restart and synchronous executable', async (context) => {
  const { host, evidence } = await exercise(context, 'sync')
  verifyTraffic(evidence, host)
  const starts = evidence.events.filter(entry => entry.event === 'spawn')
  assert.deepEqual(starts.map(entry => [entry.role, entry.generation]), [
    ['supervisor', 1], ['worker', 1], ['terminal', 1], ['claude', 1],
    ['worker', 2], ['terminal', 2], ['claude', 2], ['node', 2],
  ])
  const second = evidence.events.find(entry => entry.event === 'ready' && entry.role === 'worker' && entry.generation === 2)
  assert.ok(second)
  second.generation = 1
  assert.throws(() => { verifyTraffic(evidence, host) }, /worker\/2/)
})

test('a worker missing its preload fails acceptance', async (context) => {
  const { host, evidence } = await exercise(context, 'omit')
  assert.throws(() => { verifyTraffic(evidence, host) }, /missing or duplicate self-check: worker\/2/)
})

test('a thread without a preload fails even without network activity', async (context) => {
  const { host, evidence } = await exercise(context, 'omit-thread')
  assert.equal(evidence.escaped, 0)
  assert.throws(() => { verifyTraffic(evidence, host) }, /missing or duplicate self-check: thread\/2/)
})

for (const scenario of ['shell', 'shared', 'eval']) {
  test(scenario + ' outside the monitored tree fails acceptance', async (context) => {
    const { host, evidence } = await exercise(context, scenario)
    assert.throws(() => { verifyTraffic(evidence, host) }, /unmonitored process/)
  })
}

for (const [scenario, role, layer] of [
  ['outbound', 'claude', 'socket'],
  ['grandchild', 'node', 'socket'],
  ['udp', 'claude', 'udp'],
  ['thread', 'thread', 'socket'],
  ['resolver', 'claude', 'dns'],
] as const) {
  test(scenario + ' is blocked, attributed and rejected', async (context) => {
    const { host, evidence } = await exercise(context, scenario)
    const blocked = evidence.events.filter(entry => entry.event === 'blocked')
    assert.equal(blocked.length, 1)
    const [attempt] = blocked
    assert.ok(attempt)
    assert.equal(attempt.layer, layer)
    assert.equal(attempt.role, role)
    assert.equal(attempt.generation, 2)
    assert.ok(evidence.events.some(entry => entry.event === 'spawn' && entry.pid === attempt.pid))
    assert.equal(evidence.escaped, 0)
    assert.throws(() => { verifyTraffic(evidence, host) }, /outbound attempt/)
  })
}
