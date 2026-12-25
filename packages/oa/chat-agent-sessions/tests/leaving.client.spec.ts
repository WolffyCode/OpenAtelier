/** An agent that is away until an earlier process ended is looked for again by itself. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { followLeaving } from '../src/client/directory/leaving.ts'

it('tries again every ten seconds while an agent waits for the last process to end, and no longer', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const away = (unreachable?: AgentEntry['unreachable']) => [{ unreachable } as AgentEntry]
  const agents = createSnapshotStore(away())
  const refresh = vi.fn(() => Promise.resolve())
  const stop = followLeaving(agents, refresh)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(refresh).not.toHaveBeenCalled()
  agents.set(away('leaving'))
  agents.set(away('leaving'))
  await vi.advanceTimersByTimeAsync(25_000)
  expect(refresh).toHaveBeenCalledTimes(2)
  agents.set(away('failed'))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(refresh).toHaveBeenCalledTimes(3)
  agents.set(away('leaving'))
  stop()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(refresh).toHaveBeenCalledTimes(3)
})
