/** The real 0.22.4 receipt store and prompt dispatcher with an offline agent manager. */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OperationId } from '@openatelier/agent-contracts/public'
import type { SessionChannel } from '@openatelier/agent-contracts/host'
import { expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import { IndexStore } from '../src/index-store.ts'
import { hostId, prompt, provider, roster } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'

interface ReceiptRequest {
  agentId: string
  messageId: string
  request: { prompt: string }
  send: (pending: () => Promise<void>) => Promise<void>
}

interface ReceiptStore { send(input: ReceiptRequest): Promise<void> }

interface PromptStart {
  bind(value: { start: { status: 'started' }; turnStartedPromise: Promise<undefined>; settledPromise: Promise<never> }): void
}

async function upstream(root: string) {
  // Resolve the pinned release from its workspace consumer. No provider code is imported.
  const resolve = createRequire(new URL('../../paseo-runtime/package.json', import.meta.url)).resolve
  const dir = dirname(resolve('@getpaseo/server/daemon-control'))
  const moduleUrl = (file: string) => pathToFileURL(join(dir, file)).href
  const { MessageReceipts } = await import(moduleUrl('message-receipts/index.js')) as {
    MessageReceipts: new (directory: string) => ReceiptStore
  }
  const { sendPreparedPromptToAgent } = await import(moduleUrl('agent/agent-prompt.js')) as {
    sendPreparedPromptToAgent: (options: object) => Promise<{ started: Promise<void> }>
  }
  const receipts = new MessageReceipts(root)
  const starts: string[] = []
  const replaced = vi.fn(() => { throw new Error('Unexpected replacement') })
  const manager = {
    getAgent: () => ({ provider: 'claude' }),
    hasInFlightRun: () => starts.length > 0,
    tryRunOutOfBand: () => false,
    reloadStalePluginSession: () => Promise.resolve(),
    replaceAgentRun: replaced,
    *streamAgent(_agent: string, text: string, _options: unknown, start: PromptStart) {
      starts.push(text)
      start.bind({ start: { status: 'started' }, turnStartedPromise: Promise.resolve(undefined), settledPromise: new Promise<never>(() => {}) })
      yield undefined
    },
  }
  const deliver: SessionChannel['send'] = async (native, request, messageId) => {
    const [block] = request.prompt
    const text = block?.type === 'text' ? block.text : ''
    const agentId = native.id
    await receipts.send({
      agentId, messageId, request: { prompt: text },
      async send(pending) {
        await pending()
        const turn = await sendPreparedPromptToAgent({
          agentId, prompt: text, agentManager: manager, agentStorage: { get: () => Promise.resolve({}) },
          logger: { trace: vi.fn(), info: vi.fn(), error: vi.fn() },
        })
        await turn.started
      },
    })
    return { operationId: request.operationId, messageId, status: 'accepted' }
  }
  return { deliver, replaced, starts }
}

it('recovers the same Paseo receipt after a lost reply and provider replacement without starting another turn',
  { timeout: 15_000 }, async (test) => {
    const { env } = isolation(test)
    const { deliver, replaced, starts } = await upstream(env.PASEO_HOME)
    const host = new DirectoryHost(await IndexStore.open(env.OA_DATA_ROOT, hostId), roster, 500, vi.fn(), memoryExtensions().extensions)
    const signal = new AbortController().signal
    try {
      const first = provider()
      const dispose = host.register(first.adapter)
      const ref = await host.create(first.input, signal)
      const response = Promise.withResolvers<undefined>()
      const received = Promise.withResolvers<undefined>()
      first.channel.send.mockImplementationOnce(async (...args) => {
        const receipt = await deliver(...args)
        received.resolve(undefined)
        await response.promise
        return receipt
      })
      const sending = host.send(ref, prompt, signal)
      await received.promise
      dispose()
      const second = provider()
      second.channel.send.mockImplementation(deliver)
      host.register(second.adapter)
      response.resolve(undefined)
      const lost = await sending
      expect(lost.status).toBe('unknown')
      const next = { ...prompt, operationId: brandString<OperationId>('different') }
      await expect(host.send(ref, next, signal)).rejects.toMatchObject({ code: 'oa/busy' })
      expect(second.channel.send).not.toHaveBeenCalled()
      expect(await host.send(ref, prompt, signal)).toEqual({ ...lost, status: 'accepted' })
      expect(second.channel.send.mock.calls[0]?.[2]).toBe(lost.messageId)
      expect(starts).toEqual([prompt.prompt[0].text])
      expect(replaced).not.toHaveBeenCalled()
    } finally { await host.close() }
  })
