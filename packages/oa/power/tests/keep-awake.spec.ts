import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import { inspectTasks } from '../src/running-tasks.ts'
import { KeepAwake } from '../src/keep-awake.ts'

const INTERVAL_MS = 30_000

class FakeHolder extends EventEmitter {
  readonly kill = vi.fn(() => { this.emit('exit') })
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup() {
  const now = { isWanted: true, isBusy: true }
  const holders: FakeHolder[] = []
  const ask = vi.fn(() => Promise.resolve(now.isBusy))
  const warn = vi.fn()
  const keepAwake = new KeepAwake({
    isWanted: () => now.isWanted, isBusy: ask, checkIntervalMs: INTERVAL_MS, warn,
    hold: () => {
      const holder = new FakeHolder()
      holders.push(holder)
      return holder as Pick<ChildProcess, never> as ChildProcess
    },
  })
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const nextLook = () => vi.advanceTimersByTimeAsync(INTERVAL_MS)
  return { now, holders, ask, warn, keepAwake, settle, nextLook }
}

it('keeps the computer awake for Claude and Codex and until the workspace confirms both stopped', async () => {
  const ctx = new Context()
  const activities = new InterruptibleActivityRegistry({ warn: () => {} })
  ctx.provide('workspaceRegistry', { activities } as never)
  const { ask, holders, keepAwake, settle, nextLook } = setup()
  const signal = new AbortController().signal
  ask.mockImplementation(async () => await inspectTasks(ctx, signal) !== 'idle')
  try {
    const running = new Set(['claude', 'codex'])
    const runtime = {
      inspect: async (): Promise<'active' | 'idle'> => running.size > 0 ? 'active' : 'idle',
      freeze: async () => {}, thaw: () => {}, stop: async () => ({ kind: 'stopped' as const }),
    }
    activities.register(runtime)
    ctx.provide('oaPaseoRuntime', runtime as never)
    keepAwake.refresh()
    await settle()
    expect(holders).toHaveLength(1)
    running.delete('claude')
    await nextLook()
    expect(holders[0]!.kill).not.toHaveBeenCalled()
    running.clear()
    await nextLook()
    expect(holders[0]!.kill).toHaveBeenCalledOnce()
  } finally {
    keepAwake.dispose()
    await ctx.fiber.dispose()
  }
})

it('holds the computer once while work runs and lets go when it stops', async () => {
  const { now, holders, keepAwake, settle, nextLook } = setup()
  keepAwake.refresh()
  await settle()
  await nextLook()
  expect(holders).toHaveLength(1)
  now.isBusy = false
  await nextLook()
  expect(holders[0]!.kill).toHaveBeenCalledOnce()
  now.isBusy = true
  await nextLook()
  expect(holders).toHaveLength(2)
})

it('neither asks nor holds while the user does not want it, and lets go at once when that changes', async () => {
  const { now, holders, ask, keepAwake, settle, nextLook } = setup()
  now.isWanted = false
  keepAwake.refresh()
  await nextLook()
  expect(ask).not.toHaveBeenCalled()
  now.isWanted = true
  keepAwake.refresh()
  await settle()
  now.isWanted = false
  keepAwake.refresh()
  expect(holders[0]!.kill).toHaveBeenCalledOnce()
  await nextLook()
  expect(ask).toHaveBeenCalledOnce()
})

it('takes an unanswered question for work', async () => {
  const { holders, ask, warn, keepAwake, settle } = setup()
  ask.mockRejectedValue(new Error('no answer'))
  keepAwake.refresh()
  await settle()
  expect(holders).toHaveLength(1)
  expect(warn).toHaveBeenCalledOnce()
})

it('drops an answer that comes after it was given up', async () => {
  const { holders, ask, keepAwake, settle } = setup()
  const answer = Promise.withResolvers<boolean>()
  ask.mockReturnValue(answer.promise)
  keepAwake.refresh()
  keepAwake.dispose()
  answer.resolve(true)
  await settle()
  expect(holders).toHaveLength(0)
})

it('takes a new hold when the last one ended or could not start', async () => {
  const { holders, warn, keepAwake, settle, nextLook } = setup()
  keepAwake.refresh()
  await settle()
  holders[0]!.emit('exit')
  await nextLook()
  holders[1]!.emit('error', new Error('ENOENT'))
  expect(warn).toHaveBeenCalledOnce()
  await nextLook()
  expect(holders).toHaveLength(3)
  keepAwake.dispose()
  expect(holders[2]!.kill).toHaveBeenCalledOnce()
})
