/** Queue actions use host replies, including races with dispatch and subscription updates. */
import { expect, it, vi } from 'vitest'
import { QueueActions } from '../src/client/send/queue.ts'

type Queue = ConstructorParameters<typeof QueueActions>[1]
type Row = Parameters<QueueActions['update']>[0]['items'][number]

const row: Row = {
  id: 'first', text: 'preview', sender: { kind: 'user' }, state: 'queued',
  seq: 1, held: true, enqueuedAt: '2026-01-01T00:00:00Z',
}
const second: Row = { ...row, id: 'second', seq: 2 }
const none = new Set<string>()

function setup(items: Row[] = [row, second]) {
  const queue = {
    withdraw: vi.fn<Queue['withdraw']>(),
    promote: vi.fn<Queue['promote']>(),
  }
  const actions = new QueueActions('chat', queue)
  actions.update({ items, held: true })
  return { actions, queue }
}

it('restores the host copy with every attachment and the queued provider choice', async () => {
  const { actions, queue } = setup()
  const item: Row = {
    ...row, text: 'original',
    attachments: [
      { type: 'text', title: 'Lines 2-4', mimeType: 'text/plain', text: 'excerpt' },
      { type: 'uploaded_file', id: 'image', fileName: 'image.png', mimeType: 'image/png', role: 'image', size: 15, path: 'image.png' },
      { type: 'text', contextKind: 'chat_history', mimeType: 'text/plain', text: 'prior messages' },
    ],
    providerSwitch: { provider: 'test-provider', model: 'test-model', providerOptions: { fast: true } },
  }
  queue.withdraw.mockResolvedValueOnce({ withdrawn: true, item })
  const pending = actions.run(row.id, { kind: 'edit' })
  expect(actions.view(none).rows[0]).toMatchObject({ disabled: true })
  expect(await actions.run(row.id, { kind: 'cancel' })).toEqual({ kind: 'unavailable' })
  expect(await pending).toEqual({ kind: 'edit', text: item.text, attachments: item.attachments, providerSwitch: item.providerSwitch })
  expect(queue.withdraw).toHaveBeenCalledExactlyOnceWith('chat', row.id)
  expect(actions.view(none).rows.map(entry => entry.item.id)).toEqual([second.id])
})

it('never edits another sender or acts on a row already being sent', async () => {
  const { actions, queue } = setup([
    { ...row, sender: { kind: 'agent_message', agentId: 'other' } },
    { ...second, state: 'dispatching' },
  ])
  expect(actions.view(none).rows[0]?.canEdit).toBe(false)
  expect(await actions.run(row.id, { kind: 'edit' })).toEqual({ kind: 'unavailable' })
  expect(await actions.run(second.id, { kind: 'cancel' })).toEqual({ kind: 'unavailable' })
  expect(queue.withdraw).not.toHaveBeenCalled()
  const view = actions.view(new Set([row.id, second.id]))
  expect(view.rows.map(entry => entry.item.id)).toEqual([row.id])
  expect(view.paused).toBe(false)
})

it('leaves an edit untouched when the message began dispatching before withdrawal', async () => {
  const { actions, queue } = setup()
  queue.withdraw.mockResolvedValueOnce({ withdrawn: false, reason: 'already_dispatching' })
  expect(await actions.run(row.id, { kind: 'edit' })).toEqual({ kind: 'refused', reason: 'already_dispatching' })
  expect(actions.view(none).rows[0]).toMatchObject({ disabled: false })
})

it('cancels one row optimistically without blocking the next and rolls back only the refusal', async () => {
  const { actions, queue } = setup()
  const reply = Promise.withResolvers<Awaited<ReturnType<Queue['withdraw']>>>()
  queue.withdraw.mockReturnValueOnce(reply.promise).mockResolvedValueOnce({ withdrawn: true, item: second })
  const pending = actions.run(row.id, { kind: 'cancel' })
  expect(actions.view(none).rows.map(entry => entry.item.id)).toEqual([second.id])
  expect(await actions.run(second.id, { kind: 'cancel' })).toEqual({ kind: 'cancelled' })
  expect(actions.view(none)).toEqual({ rows: [], paused: false })
  reply.resolve({ withdrawn: false, reason: 'not_found' })
  expect(await pending).toEqual({ kind: 'refused', reason: 'not_found' })
  expect(actions.view(none).rows.map(entry => entry.item.id)).toEqual([row.id])
})

it('rolls back against the latest snapshot and propagates request errors', async () => {
  const { actions, queue } = setup()
  const error = new Error('disconnected')
  queue.withdraw.mockRejectedValueOnce(error)
  const pending = actions.run(row.id, { kind: 'cancel' })
  actions.update({ items: [second], held: false })
  await expect(pending).rejects.toBe(error)
  expect(actions.view(none).rows.map(entry => entry.item.id)).toEqual([second.id])
  queue.promote.mockRejectedValueOnce(error)
  await expect(actions.run(second.id, { kind: 'promote', preference: 'queue' })).rejects.toBe(error)
  expect(actions.view(none).rows[0]?.disabled).toBe(false)
})

it.each([
  ['queue', 'steer', []],
  ['steer', 'steer', ['first']],
  ['interrupt', 'interrupt', undefined],
] as const)('promotes under %s without inferring dispatch ids', async (preference, behavior, ids) => {
  const { actions, queue } = setup()
  queue.promote.mockResolvedValueOnce(ids ? { promoted: true, dispatchedIds: [...ids] } : { promoted: true })
  const pending = actions.run(row.id, { kind: 'promote', preference })
  expect(actions.view(none)).toMatchObject({ paused: true, rows: [{ dispatching: true }, { disabled: false }] })
  expect(await pending).toEqual({ kind: 'promoted', dispatchedIds: ids })
  expect(queue.promote).toHaveBeenCalledExactlyOnceWith('chat', row.id, behavior)
  expect(actions.view(none).rows[0]?.dispatching).toBe(ids === undefined)
  actions.update({ items: [second], held: false })
  expect(actions.view(none)).toMatchObject({ paused: false, rows: [{ item: second }] })
})

it('keeps the refusal reason when send now loses a race', async () => {
  const { actions, queue } = setup()
  queue.promote.mockResolvedValueOnce({ promoted: false, reason: 'already_dispatching' })
  expect(await actions.run(row.id, { kind: 'promote', preference: 'steer' })).toEqual({
    kind: 'refused', reason: 'already_dispatching',
  })
  expect(actions.view(none).rows[0]?.disabled).toBe(false)
})
