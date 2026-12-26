// @vitest-environment jsdom
/** The waiting messages above the composer: whose they are, and what can be done with each. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId, QueuedMessage } from '@openatelier/agent-contracts/public'
import { afterEach, expect, it, vi } from 'vitest'
import { inboxOf } from '../src/client/directory/queue.ts'
import { QueueStrip, type QueueStripProps } from '../src/client/queue/QueueStrip.tsx'
import { sessionId, translate } from './support/directory.client.ts'

afterEach(cleanup)

const message = (id: string, more: Partial<QueuedMessage> = {}): QueuedMessage => (
  { messageId: brandString<MessageId>(id), prompt: [{ type: 'text', text: `text of ${id}` }], queuedAt: 1, ...more }
)

function setup(queue: readonly QueuedMessage[], pending: readonly object[] = []) {
  const acts = {
    remove: vi.fn<QueueStripProps['remove']>(() => Promise.resolve()), sendNow: vi.fn<QueueStripProps['sendNow']>(() => Promise.resolve()),
    takeBack: vi.fn<QueueStripProps['takeBack']>(() => Promise.resolve('taken')), notify: vi.fn<QueueStripProps['notify']>(),
  }
  const props: Partial<QueueStripProps> = {
    ...acts, sessionId, t: translate, loadImage: () => new Promise(() => {}), aboutOf: ({ to }) => to && 'Moves to Codex',
    useSession: select => select({ pendingSubmissions: pending, subagent: null } as never),
    input: { queue: inboxOf(queue, () => undefined)['next-turn'] } as never,
    useStates: select => select(new Map([[sessionId, { queue }]])),
    renderFactorySlot: ((_name: string, { text }: { text: string }) => text) as never,
  }
  const { container } = render(<QueueStrip {...props as QueueStripProps} />)
  const buttonsOf = (id: string) => within(container.querySelector(`[data-queue-row="${id}"]`) as HTMLElement).getAllByRole<HTMLButtonElement>('button')
  return { ...acts, container, buttonsOf }
}

it('offers to change, remove and send a message of the user, also while no turn runs', async () => {
  const { remove, sendNow, takeBack, notify, buttonsOf } = setup([message('m1')])
  const [change, removes, sends] = buttonsOf('m1')
  expect([change, removes, sends].map(button => button?.getAttribute('aria-label'))).toEqual([
    translate('queue.edit'), translate('queue.remove'), translate('queue.steer'),
  ])
  if (sends) fireEvent.click(sends)
  await waitFor(() => { expect(sendNow).toHaveBeenCalledExactlyOnceWith('m1') })
  await waitFor(() => { expect(removes?.disabled).toBe(false) })
  if (removes) fireEvent.click(removes)
  await waitFor(() => { expect(remove).toHaveBeenCalledExactlyOnceWith('m1') })
  await waitFor(() => { expect(change?.disabled).toBe(false) })
  takeBack.mockResolvedValueOnce('sent')
  if (change) fireEvent.click(change)
  await waitFor(() => { expect(notify).toHaveBeenCalledExactlyOnceWith('info', translate('queue.alreadySent')) })
})

it('says where a message takes the conversation, changes none of somebody else and none that is on its way', () => {
  const to = { agentId: brandString<never>('codex') }
  const { container, buttonsOf } = setup([
    message('m1', { isSending: true }), message('m2', { to }), message('m3', { from: { kind: 'change-request', url: 'https://example.com/1' } }),
  ])
  fireEvent.click(screen.getByRole('button', { name: /3/u }))
  expect(buttonsOf('m1').map(({ disabled }) => disabled)).toEqual([true, true, true])
  expect(container.querySelector('[data-queue-row="m2"]')?.textContent).toContain('Moves to Codex')
  expect(buttonsOf('m3').map(button => button.getAttribute('aria-label'))).toEqual([translate('queue.remove'), translate('queue.steer')])
})

it('says why nothing came of it, and keeps the message', async () => {
  const { sendNow, notify, buttonsOf } = setup([message('m1')])
  sendNow.mockRejectedValueOnce(new Error('refused'))
  const sends = buttonsOf('m1').at(-1)
  if (sends) fireEvent.click(sends)
  await waitFor(() => { expect(notify).toHaveBeenCalledExactlyOnceWith('error', translate('queue.steerFailed')) })
  expect(sends?.disabled).toBe(false)
})

it('shows a message on its way to the queue, and nothing when none waits', () => {
  const { container } = setup([], [{ requestId: 'r1', placement: 'queued', text: 'just sent', attachments: [] }])
  expect(container.textContent).toContain('just sent')
  cleanup()
  expect(setup([]).container.childElementCount).toBe(0)
})
