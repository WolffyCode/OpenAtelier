import { sessionSize, waitForEmpty, type SessionLeader, type SessionSignal } from '@openatelier/backend-core-guard'

const rounds: [SessionSignal, number][] = [['HUP', 1000], ['TERM', 2000], ['KILL', 2000]]

/** A recovered SID needs a witness before signalling. Later rounds also cover children born during teardown. */
export async function terminate(shell: SessionLeader, recovering = false) {
  for (const [signal, graceMs] of rounds) {
    let sent = false
    const empty = await waitForEmpty(async () => {
      const count = await sessionSize(shell, sent ? undefined : signal, recovering)
      if (count > 0) {
        sent = true
        recovering = false
      }
      return count === 0
    }, graceMs)
    if (empty) return true
  }
  return false
}
