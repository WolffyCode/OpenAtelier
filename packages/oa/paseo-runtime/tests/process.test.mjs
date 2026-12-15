/** Measure the synthetic process tree independently from the runtime environment tests. */
import assert from 'node:assert/strict'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { isolation } from '../../../../openatelier/tests/0311/isolation.mjs'
import { network, runChild, verifyTraffic } from '../../../../openatelier/tests/0311/process-tree.mjs'
import { supervisorEnvironment } from '../src/environment.ts'

async function exercise(context, scenario) {
  const { root, env, decoy } = isolation(context)
  const capture = await network(context, root, scenario)
  const command = join(decoy, 'paseo')
  writeFileSync(command, '#!/bin/sh\nexit 1\n', { mode: 0o700, flag: 'wx' })
  const inherited = {
    ...env, PASEO_HOME: decoy, PASEO_CLI: command, PASEO_LISTEN: '127.0.0.1:' + capture.settings.bait,
    OA_TEST_NETWORK: 'invalid', NODE_OPTIONS: '--invalid',
  }
  const clean = supervisorEnvironment(inherited, env.PASEO_HOME, 'node')
  assert.equal(clean.PASEO_HOME, env.PASEO_HOME)
  assert.equal(clean.PASEO_CLI, undefined)
  assert.equal(clean.PASEO_LISTEN, undefined)
  assert.equal(clean.OA_TEST_NETWORK, undefined)
  await runChild(capture.settings, 'host', 1, clean)
  assert.deepEqual(readdirSync(decoy), ['paseo'])
  const evidence = capture.read()
  const started = evidence.events.filter(entry => entry.event === 'spawn')
  assert.deepEqual(started.map(entry => [entry.role, entry.generation]), [
    ['host', 1], ['supervisor', 1], ['worker', 1], ['terminal', 1], ['claude', 1],
    ['worker', 2], ['terminal', 2], ['claude', 2],
  ])
  return evidence
}

test('every generation completes the network probes before running', async context => {
  const evidence = await exercise(context, 'normal')
  verifyTraffic(evidence)
  const second = evidence.events.find(entry => entry.event === 'ready' && entry.role === 'worker' && entry.generation === 2)
  second.generation = 1
  assert.throws(() => verifyTraffic(evidence), /worker\/2/)
})

test('missing preload on a restarted worker fails acceptance', async context => {
  const evidence = await exercise(context, 'omit')
  assert.throws(() => verifyTraffic(evidence), /missing or duplicate self-check: worker\/2/)
})

test('an attempted HTTP connection in the second CLI is recorded and blocked before the bait', async context => {
  const evidence = await exercise(context, 'outbound')
  const blocked = evidence.events.filter(entry => entry.event === 'blocked')
  assert.equal(blocked.length, 1)
  assert.equal(blocked[0].layer, 'socket')
  assert.equal(blocked[0].role, 'claude')
  assert.equal(blocked[0].generation, 2)
  assert.equal(evidence.escaped, 0)
  assert.throws(() => verifyTraffic(evidence), /outbound attempt/)
})
