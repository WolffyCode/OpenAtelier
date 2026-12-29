import { sessionSize, waitForEmpty, type Identity, type SessionSignal } from '@openatelier/backend-core-guard'

const rounds: [SessionSignal, number][] = [['HUP', 1000], ['TERM', 2000], ['KILL', 2000]]

/** The SID stays reserved while the last member is alive, even after the leader exits. */
export async function terminate(shell: Identity) {
  for (const [signal, graceMs] of rounds) {
    await sessionSize(shell, signal)
    const empty = await waitForEmpty(async () => await sessionSize(shell) === 0, graceMs)
    if (empty) return true
  }
  return false
}
