import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { countRunningChats } from '../src/running-tasks.ts'

const signal = new AbortController().signal

function host(countWorking?: () => Promise<number>): Context {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  if (countWorking !== undefined) ctx.provide('oaPaseoRuntime' as never, { countWorking } as never)
  return ctx
}

it('counts the conversations that run on the daemon, and none without one', async () => {
  expect(await countRunningChats(host(), signal)).toBe(0)
  expect(await countRunningChats(host(() => Promise.resolve(2)), signal)).toBe(2)
})

it('tells no number when the daemon does not answer', async () => {
  await expect(countRunningChats(host(() => Promise.reject(new Error('gone'))), signal)).rejects.toThrow('gone')
})
