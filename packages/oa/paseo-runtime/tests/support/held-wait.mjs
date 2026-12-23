/**
 * Loaded before `stop-later.mjs`: its wait, the first one it makes, tells the test how long it is and is over when the
 * test says so. By then the script has read the journal, however slow the machine is.
 */
import { once } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import timers from 'node:timers/promises'

const { setTimeout: delay } = timers
timers.setTimeout = async (waitMs) => {
  timers.setTimeout = delay
  syncBuiltinESMExports()
  process.send(waitMs)
  await once(process, 'message')
  process.disconnect()
}
syncBuiltinESMExports()
