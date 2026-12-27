import { Context } from '@deepseek-ai/cordis'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installDesktopQuitInspection } from '../src/quit-inspection.ts'

let ctx: Context
let inspect: ReturnType<typeof installDesktopQuitInspection>
let activities: InterruptibleActivityRegistry
const countWorking = vi.fn<() => Promise<number>>()

beforeEach(() => {
  ctx = new Context()
  countWorking.mockResolvedValue(0)
  ctx.provide('oaPaseoRuntime', { countWorking } as never)
  activities = new InterruptibleActivityRegistry({ warn: () => {} })
  ctx.provide('workspaceRegistry', { activities } as never)
  inspect = installDesktopQuitInspection(ctx)
})

afterEach(async () => { await ctx.fiber.dispose() })

describe('Desktop Host quit inspection', () => {
  it('warns before quitting with Claude and Codex running and reports their count to the tray', async () => {
    countWorking.mockResolvedValue(2)
    expect(await inspect()).toMatchObject({ activeTasks: true, runningChats: 2 })
    countWorking.mockResolvedValue(0)
    expect(await inspect()).toMatchObject({ activeTasks: false, runningChats: 0 })
  })

  it.each(['active', 'unknown'] as const)('counts registered interruptible work reporting %s', async (answer) => {
    activities.register({
      inspect: () => Promise.resolve(answer),
      freeze: () => Promise.resolve(),
      thaw: () => {},
      stop: () => Promise.resolve({ kind: 'stopped' }),
    })
    expect(await inspect()).toMatchObject({ activeTasks: true, scheduledTasks: false })
  })

  it('reports an unavailable inspection when the daemon stops answering during the count', async () => {
    countWorking.mockRejectedValue(new Error('gone'))
    await expect(inspect()).rejects.toThrow('gone')
  })

  it('does not classify unavailable task services as idle', async () => {
    const empty = new Context()
    try {
      await expect(installDesktopQuitInspection(empty)()).rejects.toThrow('task services are unavailable')
    } finally { await empty.fiber.dispose() }
  })

  it('refuses inspection after disposal', async () => {
    expect(await inspect()).toMatchObject({ activeTasks: false, scheduledTasks: false })
    await ctx.fiber.dispose()
    await expect(inspect()).rejects.toThrow('Host is stopping')
  })
})

it('abandons each unanswered quit inspection before the shell deadline', async () => {
  vi.useFakeTimers()
  try {
    const signals: AbortSignal[] = []
    activities.register({
      inspect(signal) { signals.push(signal); return new Promise(() => {}) },
      freeze: async () => {},
      thaw() {},
      stop: async () => ({ kind: 'stopped' }),
    })
    for (let round = 0; round < 2; round++) {
      const answer = expect(inspect()).rejects.toThrow('timed out')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(signals[round]?.aborted).toBe(true)
      await answer
    }
  } finally { vi.useRealTimers() }
})
