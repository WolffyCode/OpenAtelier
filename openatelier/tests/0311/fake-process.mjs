/** Synthetic Host, supervisor, worker, terminal and CLI. Test inputs have no ambient defaults. */
import assert from 'node:assert/strict'
import http from 'node:http'
import { runChild } from './process-tree.mjs'

const settings = JSON.parse(process.env.OA_TEST_NETWORK)
const { role, generation, scenario, bait } = settings

switch (role) {
  case 'host':
    await runChild(settings, 'supervisor', generation)
    break
  case 'supervisor':
    await runChild(settings, 'worker', generation)
    await runChild(settings, 'worker', generation + 1)
    break
  case 'worker':
    await runChild(settings, 'terminal', generation)
    await runChild(settings, 'claude', generation)
    break
  case 'terminal':
    break
  case 'claude':
    if (scenario === 'outbound' && generation === 2) {
      await assert.rejects(new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: bait }, resolve).on('error', reject)
      }), { message: 'OA_NETWORK_BLOCKED' })
    }
    break
  default:
    throw new Error('Unexpected fixture process')
}
