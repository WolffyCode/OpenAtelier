import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { countRunningChats } from '../src/running-tasks.ts'

const signal = new AbortController().signal

interface TestAgent {
  readonly status: 'idle' | 'running'
  readonly session: { readonly header: { readonly origin?: string } }
}

function agent(status: TestAgent['status'], origin?: string): TestAgent {
  return { status, session: { header: origin === undefined ? {} : { origin } } }
}

function host(agents: readonly TestAgent[], countWorking?: () => Promise<number>): Context {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('agents', { list: () => agents } as never)
  if (countWorking !== undefined) ctx.provide('oaPaseoRuntime' as never, { countWorking } as never)
  return ctx
}

it('counts running conversations of every agent, without the subagents they opened', async () => {
  const agents = [agent('running'), agent('running', 'subagent'), agent('idle')]
  expect(await countRunningChats(host(agents), signal)).toBe(1)
  expect(await countRunningChats(host(agents, () => Promise.resolve(2)), signal)).toBe(3)
})

it('tells no number when the daemon does not answer', async () => {
  await expect(countRunningChats(host([], () => Promise.reject(new Error('gone'))), signal)).rejects.toThrow('gone')
})
