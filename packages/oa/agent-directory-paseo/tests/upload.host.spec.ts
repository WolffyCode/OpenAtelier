/** Upload bytes behind the released private daemon, with stand-ins for both commands. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { upload } from '../src/upload.ts'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { machine, signal, hostId, replyMs, supplier, windowOn } from './support/host-machine.ts'

test('the daemon stores separate copies under its private home and accepts exactly 50 MiB', { timeout: 120_000 }, async () => {
  const { paths, start, close } = await machine()
  const run = await start()
  try {
    const lease = await run.runtime.acquire(signal)
    try {
      const ids = new Set<string>()
      for (const bytes of [Buffer.from('列名\n甲'), Buffer.from('列名\n乙'), Buffer.alloc(50 * 1024 * 1024, 65)]) {
        const file = await upload(lease.client, { fileName: '测试.csv', mimeType: 'text/csv', bytes })
        expect(file.path).toBe(join(paths.data, 'paseo', 'uploads', file.id, '测试.csv'))
        expect(readFileSync(file.path).equals(bytes)).toBe(true)
        ids.add(file.id)
      }
      expect(ids.size).toBe(3)
    } finally {
      lease.release()
    }
  } finally {
    await run.stop()
    await close()
  }
})

test('files reach the stand-in command alone and survive queue withdrawal and a provider switch', { timeout: 120_000 }, async () => {
  const { paths, start, close, noted } = await machine()
  const run = await start()
  try {
    const seat = { agentId: claudeCodeId, supplierId: supplier('official'), modelId: 'claude-haiku-5-5', modeId: 'default' }
    const query = { hostId, cwd: paths.work, ...seat }
    const ref = await run.host.create({ ...query, operationId: operation('create') }, signal)
    const view = windowOn(run.host, ref)
    const pdf = { fileName: '中文.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.4') }
    const file = await run.host.ask(query, 'upload', signal, (provider, scope) => provider.upload?.(pdf, scope))
    expect(readFileSync(file.path)).toEqual(pdf.bytes)
    await run.host.send(ref, { prompt: [file], operationId: operation('only') }, signal)
    await until(() => view.reply() === 'ok', replyMs, 'file alone')
    expect(noted('message').at(-1)?.text).toContain(file.path)
    await view.send('COUNT 400')
    await until(() => view.reply().includes('\n3'), replyMs, 'counting')
    const to = { agentId: codexId, supplierId: supplier('relay'), modelId: 'relay-model', modeId: 'auto', strengthId: 'low' }
    const picture = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } as const
    const receipt = await run.host.send(ref, { prompt: [picture, file], whenBusy: 'queue', to, operationId: operation('both') }, signal)
    await until(() => view.state.session.queue?.length === 1, replyMs, 'mixed queue')
    const back = await run.host.withdraw(ref, receipt.messageId, signal)
    expect(back.prompt).toContainEqual(file)
    expect(back.prompt.some(block => block.type === 'image')).toBe(true)
    await run.host.send(ref, { prompt: back.prompt, to, whenBusy: 'queue', operationId: operation('again') }, signal)
    await until(() => noted('message').some(note => note.name === 'codex' && note.text.includes(file.path)), 60_000, 'files after switch')
    await view.close()
  } finally {
    await run.stop()
    await close()
  }
})
