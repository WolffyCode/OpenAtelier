/** The processes behind the window, as the guard registers them. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, guardClient } from '../../../../packages/oa/backend-core/guard/src/index.ts'
import { until } from './proof.mjs'

/** A guard that leaves removes its own entry and keeps the empty directory. */
function registered(root) {
  const directory = join(root, 'data/run/guard/current')
  if (!existsSync(directory)) return
  const [name, ...others] = readdirSync(directory)
  assert.equal(others.length, 0)
  return name && JSON.parse(readFileSync(join(directory, name), 'utf8'))
}

export async function background(root) {
  const { pid, started, path } = registered(root)
  const guard = { pid, started }
  assert.ok(alive(guard))
  const client = guardClient(path)
  const [backend, service] = [await client.get('backend'), await client.get('paseo')]
  assert.ok(backend && alive(backend))
  assert.ok(service && alive(service))
  return { guard, backend, service }
}

/** The old guard and its backend leave. The service that holds the running answer does not. */
export async function handedOver(root, old) {
  await until(() => !alive(old.guard) && !alive(old.backend))
  const next = await background(root)
  assert.notEqual(next.guard.pid, old.guard.pid)
  assert.notEqual(next.backend.pid, old.backend.pid)
  assert.deepEqual(next.service, old.service)
  return next
}

/** After quitting: the registration is empty, the known processes are gone, and nothing else runs from either folder. */
export async function stopped(root, application, known) {
  await until(() => {
    if (registered(root) || known.some(target => alive(target))) return false
    const commands = execFileSync('/bin/ps', ['-axww', '-o', 'command='], { encoding: 'utf8', maxBuffer: Infinity })
    return !commands.includes(root + '/') && !commands.includes(application + '/')
  })
}
