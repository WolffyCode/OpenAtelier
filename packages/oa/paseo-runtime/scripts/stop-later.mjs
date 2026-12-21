/**
 * Stops a private daemon that outlived its Host, once the discovery that kept it from being stopped is certainly over.
 * The Host starts this on its way out. It leaves the daemon alone when another Host took it over meanwhile.
 * Usage: node stop-later.mjs <daemon home> <ownership journal> <milliseconds to wait>
 */
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { readDaemonInstance, stopDaemonInstance } from '@getpaseo/server/daemon-control'

const stopMs = 30_000
const [home, journal, wait] = process.argv.slice(2)
// The Host's last word on the daemon. Any later write means another Host owns it.
const left = readFileSync(journal, 'utf8')
await delay(Number(wait))
const { owner } = JSON.parse(left)
const instance = await readDaemonInstance(home)
const isOurs = instance?.pid === owner.pid && instance.startedAt === owner.startedAt
if (isOurs && readFileSync(journal, 'utf8') === left) {
  await stopDaemonInstance(home, { instance, force: false, keepTerminals: false, timeoutMs: stopMs })
}
