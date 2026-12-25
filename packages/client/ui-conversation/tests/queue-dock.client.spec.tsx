// @vitest-environment jsdom
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
/**
 * QueueDock rendering and operations: authoritative rows, editing in the composer, order,
 * collapse state, removal, QueueDock Steer, failure notices, and live retirement.
 */
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type {
  SessionListState, SessionSnapshot, UseProjection,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { UserMessage } from '@deepseek-ai/dsh-llm/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  allowAllAccess, bindSnapshotSelector, conversationSnapshot, makeTranslate,
} from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { InputState } from '../src/client/contract/input.ts'
import { zh } from '../src/client/locales.ts'
import { QueueDock, queueDockEntry, type QueueDockInjected, type QueueDockProps } from '../src/client/queue/QueueDock.tsx'
import type { UserTextInput } from '../src/client/index.ts'
import { createUserTextFixture } from './user-text-component-fixture.client.tsx'

// Every session-scope fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']

afterEach(cleanup)


const SID = 's1' as SessionId
const iid = (id: string): MessageId => id as MessageId

function row(id: string, text: string | null, preview = text ?? '[image]'): UserMessage {
  return {
    id: iid(id), role: 'user', source: { kind: 'user' },
    content: text === null
      ? [
        ...(preview === '[image]' ? [] : [{ type: 'text' as const, text: preview.replace(/ \[image\]$/u, '') }]),
        { type: 'image', data: 'x' } as never,
      ]
      : [{ type: 'text', text }],
  }
}

interface TestSnapshot extends SessionSnapshot {
  readonly testInbox: InboxState
}

function snapshotWith(queue: UserMessage[], nextStep: UserMessage[] = []): TestSnapshot {
  return {
    sessionId: SID, running: true, removed: false, openState: 'open', openError: null,
    hasMore: false, loadingOlder: false, historyLoadStatus: 'idle', historyWasPartial: false, promptError: null, blank: false, subagent: null,
    pendingSubmissions: [],
    lastAgentError: null, promptAttempted: true, awaitingFirstTurn: false,
    testInbox: { 'next-turn': queue, 'next-step': nextStep },
  }
}

/** Minimal live source backing the Session and Inbox projection hooks. */
function liveSession(initial: TestSnapshot) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const useSession: SnapshotSelectorHook<SessionSnapshot> = selector =>
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      () => selector(snapshot),
    )
  const useProjection = ((
    key: string,
    selector: (value: InboxState | undefined) => unknown = value => value,
  ) => useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => selector(key === 'inbox' ? snapshot.testInbox : undefined),
  )) as UseProjection
  return {
    useSession,
    useProjection,
    push(next: TestSnapshot): void {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
  }
}

const INPUT_STATE: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }

const t: QueueDockProps['t'] = makeTranslate(zh, commonZh)
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

function kitFor(snapshot: SessionSnapshot, injected: Partial<QueueDockInjected> = {}) {
  const renderText = createUserTextFixture()
  const renderFactorySlot: QueueDockProps['renderFactorySlot'] = (name, owner) => {
    if (name !== 'conversation.user.text') throw new Error(`Unexpected queue Factory: ${name}`)
    return renderText(owner as UserTextInput)
  }
  return {
    sessionId: SID,
    renderFactorySlot,
    t,
    usePanelInfo,
    useSessions: (() => { throw new Error('unused') }) as SnapshotSelectorHook<SessionListState>,
    useSessionRetainInfo: () => undefined,
    useResource,
    useSessionStatus: bindSnapshotSelector(
      createSnapshotStore<SessionStatusSnapshot>(new Map()),
    ),
    useWorkspaces: (() => { throw new Error('unused') }) as never,
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    ...responsiveHooks(), ...themeHooks(),
    useProjection: (() => undefined) as never,
    useConversation: bindSnapshotSelector(createSnapshotStore(conversationSnapshot())),
    useChat: (() => { throw new Error('unused') }) as QueueDockProps['useChat'],
    useTrajectory: (() => { throw new Error('unused') }) as QueueDockProps['useTrajectory'],
    useInput: (() => { throw new Error('unused') }) as never,
    inputActions: { setDraft: () => {}, submit: () => {} } as never,
    session: snapshot,
    input: INPUT_STATE,
    updateQueue: vi.fn(() => Promise.resolve()),
    notify: vi.fn(),
    loadImage: vi.fn(() => Promise.resolve('blob:unused')),
    takeBack: vi.fn(() => Promise.resolve('taken' as const)),
    ...injected,
  }
}

/** One queued row carrying a durable image reference (plus optional leading text). */
function imageRow(id: string, refId: string, text = ''): UserMessage {
  return {
    id: iid(id), role: 'user', source: { kind: 'user' },
    content: [
      ...text === '' ? [] : [{ type: 'text' as const, text }],
      {
        type: 'image',
        attachment: { attachmentId: refId, mediaType: 'image/png', bytes: 1, width: 1, height: 1 },
      } as never,
    ],
  }
}

describe('QueueDock', () => {
  it('keeps the same quote preview when a queued echo hands off to Host content', () => {
    const requestId = 'quote-handoff' as SessionSnapshot['pendingSubmissions'][number]['requestId']
    const content = [{ type: 'text' as const, text: '> @literal /review' }]
    const initial = { ...snapshotWith([]), pendingSubmissions: [{ requestId, placement: 'queued' as const,
      time: 1000, text: content[0]!.text, attachments: [] }] }
    const source = liveSession(initial)
    const view = render(<QueueDock {...kitFor(initial)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(view.container.querySelector('[data-quote-preview-text]')?.textContent).toBe('@literal /review')
    const queued: UserMessage = { ...row('accepted-quote', ''), content, source: { kind: 'user', rpcId: requestId } }
    act(() => { source.push(snapshotWith([queued])) })
    expect(view.container.querySelectorAll('[data-quote-preview]')).toHaveLength(1)
    expect(view.container.querySelector('[data-quote-preview-text]')?.textContent).toBe('@literal /review')
    expect(view.container.querySelector('[data-ref-chip]')).toBeNull()
  })

  it.each(['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA'])(
    'keeps repeated queued submissions in Dock through acceptance and FIFO claims (%s)', (hostOrder) => {
      const pending: SessionSnapshot['pendingSubmissions'] = ['A', 'B', 'C'].map(id => ({
        requestId: id as never, placement: 'queued', time: 1_000,
        text: `input ${id}`, attachments: [],
      }))
      const initial = { ...snapshotWith([]), pendingSubmissions: pending }
      const source = liveSession(initial)
      const view = render(<QueueDock {...kitFor(initial)} useSession={source.useSession} useProjection={source.useProjection} />)
      fireEvent.click(view.getByRole('button', { name: /3 条排队消息/ }))
      const order = () => [...view.container.querySelectorAll('[data-queue-dock] li')]
        .map(element => pending.find(input => element.textContent?.includes(input.text))!.requestId)
      expect(order()).toEqual(['A', 'B', 'C'])
      const queued: UserMessage[] = []
      for (const id of hostOrder) {
        const submission = pending.find(input => input.requestId === id)!
        queued.push({ ...row(id, submission.text), source: { kind: 'user', rpcId: submission.requestId } })
        const remaining = pending.filter(input => !hostOrder.slice(0, queued.length).includes(input.requestId))
        act(() => { source.push({ ...snapshotWith([...queued]), pendingSubmissions: remaining }) })
        expect(order()).toEqual([...queued.map(item => item.id), ...remaining.map(input => input.requestId)])
      }
      for (let claimed = 1; claimed <= queued.length; claimed++) {
        act(() => { source.push(snapshotWith(queued.slice(claimed))) })
        expect(order()).toEqual(hostOrder.slice(claimed).split(''))
      }
      expect(view.container.querySelector('[data-queue-dock]')).toBeNull()
    },
  )

  it('renders null while the queue is empty', () => {
    const snap = snapshotWith([])
    const source = liveSession(snap)
    const { container } = render(<QueueDock {...kitFor(snap)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(container.innerHTML).toBe('')
  })

  it('renders a queued local echo in the dock and hands off by rpcId', () => {
    const pending = {
      ...snapshotWith([]),
      pendingSubmissions: [{
        requestId: 'req-local-queue' as never,
        placement: 'queued' as const,
        time: 1,
        text: '等待上传',
        attachments: [
          {
            type: 'image' as const,
            value: { previewUrl: 'blob:queue-preview', name: 'queue.png' },
          },
          {
            type: 'file' as const,
            value: {
              attachmentId: 'file-local' as never,
              name: 'notes.txt',
              bytes: 2447 * 1024 * 1024,
            },
          },
        ],
      }],
    }
    const source = liveSession(pending)
    const props = kitFor(pending)
    const view = render(<QueueDock {...props} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(view.getByText('等待上传').closest('[data-submission-echo]')).not.toBeNull()
    expect(view.getByRole('img', { name: '排队消息图片' }).getAttribute('src')).toBe('blob:queue-preview')
    expect(view.getByLabelText('排队文件 notes.txt').textContent).toContain('2.4GB')
    expect(view.getByRole('status').textContent).toBe('发送中…')
    for (const name of ['编辑排队消息', '删除排队消息', '插话发送']) {
      const button = view.getByRole('button', { name }) as HTMLButtonElement
      expect(button.disabled).toBe(true)
      fireEvent.click(button)
    }
    expect(props.updateQueue).not.toHaveBeenCalled()
    expect(view.queryByRole('textbox')).toBeNull()

    act(() => {
      source.push({
        ...pending,
        testInbox: { 'next-turn': [{ ...row('accepted', '等待上传'), source: { kind: 'user', rpcId: 'req-local-queue' as never } }], 'next-step': [] },
      })
    })
    expect(view.getAllByText('等待上传')).toHaveLength(1)
    expect(view.container.querySelector('[data-submission-echo]')).toBeNull()
    expect(view.queryByRole('status')).toBeNull()
    for (const name of ['编辑排队消息', '删除排队消息', '插话发送']) {
      expect((view.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false)
    }
  })

  it('omits a local Chat submission while keeping other queued rows and queued echoes', () => {
    const local = { ...row('idle', '留在正文'), source: { kind: 'user' as const, rpcId: 'idle-request' as never } }
    const pending: TestSnapshot = {
      ...snapshotWith([local, row('older', '原有排队')]),
      pendingSubmissions: [{
        requestId: 'idle-request' as never, placement: 'transcript', time: 1, text: '留在正文', attachments: [],
      }],
    }
    const source = liveSession(pending)
    const view = render(<QueueDock {...kitFor(pending)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(view.queryByText('留在正文')).toBeNull()
    expect(view.getByText('原有排队')).toBeTruthy()
    expect((view.getByRole('button', { name: '编辑排队消息' }) as HTMLButtonElement).disabled).toBe(false)
    act(() => { source.push({ ...pending, pendingSubmissions: [...pending.pendingSubmissions, {
      requestId: 'queued-request' as never, placement: 'queued', time: 2, text: '新排队回显', attachments: [],
    }] }) })
    fireEvent.click(view.getByRole('button', { name: '2 条排队消息发送中…' }))
    expect(view.queryByText('留在正文')).toBeNull()
    expect(view.getByText('原有排队')).toBeTruthy()
    expect(view.getByText('新排队回显').closest('[data-submission-echo]')).not.toBeNull()
  })

  it('loads the durable thumbnail after replacing a local image echo', async () => {
    const pending: TestSnapshot = {
      ...snapshotWith([]),
      pendingSubmissions: [{
        requestId: 'req-image' as never, placement: 'queued', time: 1,
        text: 'queued image',
        attachments: [{
          type: 'image', value: { previewUrl: 'blob:local-preview', name: 'queue.png' },
        }],
      }],
    }
    const image = Promise.withResolvers<string>()
    const loadImage = vi.fn(() => image.promise)
    const source = liveSession(pending)
    const view = render(
      <QueueDock {...kitFor(pending, { loadImage })} useSession={source.useSession} useProjection={source.useProjection} />,
    )
    expect(view.getByRole('img', { name: '排队消息图片' }).getAttribute('src')).toBe('blob:local-preview')
    expect(loadImage).not.toHaveBeenCalled()

    act(() => {
      source.push({
        ...pending,
        testInbox: { 'next-turn': [{ ...imageRow('accepted-image', 'durable-image', 'queued image'), source: { kind: 'user', rpcId: 'req-image' as never } }], 'next-step': [] },
      })
    })
    expect(view.container.querySelector('[data-submission-echo]')).toBeNull()
    expect(view.getByText('queued image')).toBeTruthy()
    expect(view.getByRole('button', { name: '删除排队消息' })).toHaveProperty('disabled', false)
    expect(view.queryByRole('img', { name: '排队消息图片' })).toBeNull()
    expect(loadImage).toHaveBeenCalledOnce()

    await act(async () => { image.resolve('blob:durable-image'); await image.promise })
    const thumbnail = view.getByRole('img', { name: '排队消息图片' })
    expect(thumbnail.getAttribute('src')).toBe('blob:durable-image')
    expect(thumbnail.closest('li')?.hasAttribute('data-submission-echo')).toBe(false)
  })

  it('keeps sending status visible while a queue containing local submissions is collapsed', () => {
    const pending: TestSnapshot = {
      ...snapshotWith([row('accepted', '已排队')]),
      pendingSubmissions: [{
        requestId: 'req-waiting' as never, placement: 'queued', time: 1,
        text: '等待发送', attachments: [],
      }],
    }
    const source = liveSession(pending)
    const view = render(<QueueDock {...kitFor(pending)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(view.getByRole('status').textContent).toBe('发送中…')
    const header = view.getByRole('button', { name: /2 条排队消息\s*发送中…/ })
    expect(header.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(header)
    expect(view.getAllByRole('status')).toHaveLength(1)
    expect(view.getByRole('status').closest('[data-submission-echo]')).not.toBeNull()
    act(() => { source.push(snapshotWith([row('accepted', '已排队')])) })
    expect(view.queryByRole('status')).toBeNull()
  })

  it('leaves pending steering to the conversation flow', () => {
    const snap = snapshotWith([], [row('s-1', 'interrupt')])
    const source = liveSession(snap)
    const { container } = render(<QueueDock {...kitFor(snap)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(container.innerHTML).toBe('')
  })

  it('renders one row directly and defaults multiple rows to a collapsible count header', () => {
    const single = snapshotWith([row('i-1', 'one')])
    const source = liveSession(single)
    const view = render(<QueueDock {...kitFor(single)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(view.queryByRole('button', { name: '1 条排队消息' })).toBeNull()
    expect(view.getByText('one')).toBeTruthy()

    act(() => { source.push(snapshotWith([row('i-1', 'one'), row('i-2', 'two')])) })
    const header = view.getByRole('button', { name: '2 条排队消息' })
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById(header.getAttribute('aria-controls')!)).toBeTruthy()
    // Collapsed exposes the count header only: the row actions are not rendered.
    expect(view.getAllByRole('button')).toEqual([header])
    expect(view.queryByText('one')).toBeNull()
    expect(view.queryByText('two')).toBeNull()

    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('true')
    // Expanded renders one Edit/Remove/Steer group per row, plus the header.
    expect(view.getAllByRole('button')).toHaveLength(1 + 2 * 3)
    expect(view.getByText('one')).toBeTruthy()
    expect(view.getByText('two')).toBeTruthy()

    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(view.getAllByRole('button')).toEqual([header])
    expect(view.queryByText('one')).toBeNull()
  })

  it('portals a row action tooltip out of the panel, where the input card cannot cover it', () => {
    vi.useFakeTimers()
    try {
      const single = snapshotWith([row('i-tip', 'queued draft')])
      const source = liveSession(single)
      const view = render(<QueueDock {...kitFor(single)} useSession={source.useSession} useProjection={source.useProjection} />)
      fireEvent.pointerEnter(view.getByLabelText('删除排队消息'))
      act(() => { vi.advanceTimersByTime(500) })
      const tooltip = view.getByRole('tooltip')
      expect(tooltip.textContent).toBe('删除排队消息')
      expect(tooltip.parentElement).toBe(document.body)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps an in-flight row action visible when another item arrives', async () => {
    const single = snapshotWith([row('i-remove', 'remove me')])
    const source = liveSession(single)
    let finishUpdate: (() => void) | undefined
    const updateQueue = vi.fn(() => new Promise<void>((resolve) => { finishUpdate = resolve }))
    const view = render(
      <QueueDock {...kitFor(single, { updateQueue })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    fireEvent.click(view.getByLabelText('删除排队消息'))
    act(() => {
      source.push(snapshotWith([row('i-remove', 'remove me'), row('i-2', 'second')]))
    })

    const header = view.getByRole('button', { name: '2 条排队消息' })
    expect(header).toHaveProperty('disabled', true)
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(view.getByText('remove me')).toBeTruthy()
    expect(view.getByText('second')).toBeTruthy()

    expect(updateQueue).toHaveBeenCalledOnce()
    await act(async () => {
      finishUpdate?.()
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(header).toHaveProperty('disabled', false)
      expect(header.getAttribute('aria-expanded')).toBe('false')
    })
  })

  it('defaults a new multi-row queue to collapsed after the prior queue empties', () => {
    const first = snapshotWith([row('i-1', 'one'), row('i-2', 'two')])
    const source = liveSession(first)
    const view = render(<QueueDock {...kitFor(first)} useSession={source.useSession} useProjection={source.useProjection} />)
    fireEvent.click(view.getByRole('button', { name: '2 条排队消息' }))
    expect(view.getByText('one')).toBeTruthy()

    act(() => { source.push(snapshotWith([])) })
    expect(view.container.innerHTML).toBe('')
    act(() => {
      source.push(snapshotWith([row('i-3', 'three'), row('i-4', 'four')]))
    })

    const header = view.getByRole('button', { name: '2 条排队消息' })
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(view.queryByText('three')).toBeNull()
  })

  it('displays complete previews with compressed whitespace and CSS ellipsis', () => {
    const text = `  before \n  ${'🙂'.repeat(201)}  after`
    const snap = snapshotWith([row('long-preview', text)])
    const source = liveSession(snap)
    const props = kitFor(snap)
    const renderFactory = vi.spyOn(props, 'renderFactorySlot')
    const view = render(<QueueDock {...props} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(renderFactory).toHaveBeenCalledWith('conversation.user.text', {
      text, facts: { collapseWhitespace: true, trimWhitespace: true }, interactive: false, ellipsis: true,
    })
    expect(view.getByRole('listitem').textContent).toBe(`before ${'🙂'.repeat(201)} after`)
  })

  it('hands a message to the composer to be changed, and says so when it was sent meanwhile or does not fit', async () => {
    const snap = snapshotWith([imageRow('i-edit', 'att-1', 'before')])
    const source = liveSession(snap)
    const takeBack = vi.fn<QueueDockInjected['takeBack']>().mockResolvedValue('taken')
    const props = kitFor(snap, { takeBack })
    const view = render(<QueueDock {...props} useSession={source.useSession} useProjection={source.useProjection} />)
    const edit = async () => {
      await act(async () => { fireEvent.click(view.getByRole('button', { name: '编辑排队消息' })) })
    }
    await edit()
    expect(takeBack).toHaveBeenCalledExactlyOnceWith(snap.testInbox['next-turn'][0])
    expect(props.updateQueue).not.toHaveBeenCalled()
    expect(props.notify).not.toHaveBeenCalled()
    takeBack.mockResolvedValueOnce('sent')
    await edit()
    expect(props.notify).toHaveBeenLastCalledWith('info', '已经发出去了')
    takeBack.mockResolvedValueOnce('refused')
    await edit()
    expect(props.notify).toHaveBeenLastCalledWith('error', '没能放回输入框，请重试')
    takeBack.mockResolvedValueOnce('unconfirmed')
    await edit()
    expect(props.notify).toHaveBeenLastCalledWith('error', '已经放回输入框，但没确认从队列里删掉，队列里可能还有一份')
    takeBack.mockRejectedValueOnce(new Error('offline'))
    await edit()
    expect(props.notify).toHaveBeenLastCalledWith('error', '没能放回输入框，请重试')
    expect(view.queryByRole('textbox')).toBeNull()
  })

  it.each([
    ['text', { ...INPUT_STATE, draft: 'unsent' }], ['an attachment', { ...INPUT_STATE, attachmentIds: ['a' as never] }],
  ])('locks editing while the composer holds %s', (_name, input) => {
    const snap = snapshotWith([row('i-1', 'one')])
    const source = liveSession(snap)
    const view = render(<QueueDock {...kitFor(snap)} input={input} useSession={source.useSession} useProjection={source.useProjection} />)
    const edit = view.getByRole('button', { name: '编辑排队消息' })
    expect([(edit as HTMLButtonElement).disabled, edit.getAttribute('title')]).toEqual([true, '输入框里还有没发的'])
    expect((view.getByRole('button', { name: '删除排队消息' }) as HTMLButtonElement).disabled).toBe(false)
  })

  /** Three expanded rows of the height the strip gives them. */
  function openStrip(testInbox: Partial<InboxState> = {}) {
    const snap = snapshotWith(['a', 'b', 'c'].map(id => row(id, `message ${id}`)))
    const source = liveSession({ ...snap, testInbox: { ...snap.testInbox, ...testInbox } })
    const moved = Promise.withResolvers<undefined>()
    const updateQueue = vi.fn<QueueDockInjected['updateQueue']>(() => moved.promise)
    const props = kitFor(snap, { updateQueue })
    const view = render(<QueueDock {...props} useSession={source.useSession} useProjection={source.useProjection} />)
    fireEvent.click(view.getByRole('button', { name: /3 条排队消息/ }))
    const rowOf = (id: string) => view.container.querySelector<HTMLElement>(`[data-queue-row="${id}"]`)!
    for (const id of ['a', 'b', 'c']) {
      Object.defineProperty(rowOf(id), 'offsetHeight', { value: 36 })
      rowOf(id).setPointerCapture = vi.fn()
    }
    const order = () => [...view.container.querySelectorAll('[data-queue-row]')].map(element => element.getAttribute('data-queue-row')).join('')
    const press = (target: Element) => { fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientY: 100 }) }
    const drag = (clientY: number) => { fireEvent.pointerMove(window, { pointerId: 1, clientY }) }
    return { view, props, updateQueue, moved, rowOf, order, press, drag, source, snap }
  }

  it('moves a row dragged by anything but its buttons, and shows the new order before the Host has it', async () => {
    const { view, updateQueue, moved, rowOf, order, press, drag } = openStrip()
    press(rowOf('c').querySelector('button')!)
    drag(0)
    expect(view.container.querySelector('[data-queue-place]')).toBeNull()
    press(rowOf('c'))
    drag(98)
    expect(view.container.querySelector('[data-queue-place]')).toBeNull()
    drag(20)
    // Two rows up and no further than the first place.
    expect(rowOf('c').style.translate).toBe('0 -72px')
    expect(view.container.querySelector<HTMLElement>('[data-queue-place]')?.style.top).toBe('0px')
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(updateQueue).toHaveBeenCalledExactlyOnceWith('c', { kind: 'move', order: ['a', 'b', 'c'], to: 0 })
    expect(order()).toBe('cab')
    await act(async () => { moved.resolve(undefined) })
    expect(order()).toBe('cab')
  })

  it('sends one change after another, each once the Host has the one before, and keeps the row in hand', async () => {
    const { updateQueue, moved, rowOf, order, source } = openStrip()
    const stored = (...ids: string[]) => { act(() => { source.push(snapshotWith(ids.map(id => row(id, `message ${id}`)))) }) }
    rowOf('a').focus()
    fireEvent.keyDown(rowOf('a'), { key: 'ArrowDown', altKey: true })
    expect(document.activeElement).toBe(rowOf('a'))
    fireEvent.keyDown(rowOf('a'), { key: 'ArrowDown', altKey: true })
    expect([order(), document.activeElement === rowOf('a')]).toEqual(['bca', true])
    expect(updateQueue).toHaveBeenCalledExactlyOnceWith('a', { kind: 'move', order: ['a', 'b', 'c'], to: 1 })
    // The answer comes before the Host tells the new order; the next change goes by that order.
    await act(async () => { moved.resolve(undefined) })
    expect(updateQueue).toHaveBeenCalledOnce()
    stored('b', 'a', 'c')
    expect(updateQueue).toHaveBeenCalledTimes(2)
    expect(updateQueue).toHaveBeenLastCalledWith('a', { kind: 'move', order: ['b', 'a', 'c'], to: 2 })
    expect(order()).toBe('bca')
    stored('b', 'c', 'a')
    expect(order()).toBe('bca')
  })

  it('leaves the keyboard where the user took it after an arrow that had no place to move the row to', () => {
    const { view, updateQueue, rowOf, source } = openStrip()
    const composer = view.container.ownerDocument.body.appendChild(document.createElement('textarea'))
    onTestFinished(() => { composer.remove() })
    rowOf('c').focus()
    fireEvent.keyDown(rowOf('c'), { key: 'ArrowDown', altKey: true })
    expect(updateQueue).not.toHaveBeenCalled()
    composer.focus()
    act(() => { source.push(snapshotWith([row('b', 'message b'), row('c', 'message c')])) })
    expect(document.activeElement).toBe(composer)
  })

  it('leaves out what another place shows, and orders the rest among themselves', () => {
    const { updateQueue, rowOf, order, source, snap } = openStrip()
    act(() => { source.push({ ...snap, testInbox: { ...snap.testInbox, shownElsewhere: ['a'] } }) })
    expect(order()).toBe('bc')
    fireEvent.keyDown(rowOf('c'), { key: 'ArrowUp', altKey: true })
    expect(updateQueue).toHaveBeenCalledWith('c', { kind: 'move', order: ['b', 'c'], to: 0 })
  })

  it('shows the order of the Host again when the queue changed meanwhile, and sends no more', () => {
    const { updateQueue, rowOf, order, source } = openStrip()
    fireEvent.keyDown(rowOf('c'), { key: 'ArrowUp', altKey: true })
    fireEvent.keyDown(rowOf('c'), { key: 'ArrowUp', altKey: true })
    expect(order()).toBe('cab')
    act(() => { source.push(snapshotWith([row('b', 'message b'), row('c', 'message c')])) })
    expect(order()).toBe('bc')
    expect(updateQueue).toHaveBeenCalledOnce()
  })

  it('leaves the order alone when a drag is given up or ends where it began', () => {
    const { view, updateQueue, rowOf, press, drag } = openStrip()
    press(rowOf('a'))
    drag(140)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(view.container.querySelector('[data-queue-place]')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 1 })
    press(rowOf('a'))
    drag(110)
    fireEvent.pointerUp(window, { pointerId: 1 })
    press(rowOf('a'))
    drag(140)
    fireEvent.pointerCancel(window, { pointerId: 1 })
    expect(updateQueue).not.toHaveBeenCalled()
  })

  it('moves the focused row with Alt and an arrow, and says when the order was refused', async () => {
    const { updateQueue, props, rowOf, moved, order } = openStrip()
    fireEvent.keyDown(rowOf('b'), { key: 'ArrowDown' })
    fireEvent.keyDown(rowOf('a'), { key: 'ArrowUp', altKey: true })
    fireEvent.keyDown(rowOf('c'), { key: 'ArrowDown', altKey: true })
    expect(updateQueue).not.toHaveBeenCalled()
    fireEvent.keyDown(rowOf('b'), { key: 'ArrowDown', altKey: true })
    expect(updateQueue).toHaveBeenCalledExactlyOnceWith('b', { kind: 'move', order: ['a', 'b', 'c'], to: 2 })
    await act(async () => { moved.reject(new Error('stale')) })
    expect(props.notify).toHaveBeenCalledExactlyOnceWith('error', '没换成顺序，队列刚刚变了')
    expect(order()).toBe('abc')
  })

  it.each([['sending', '发送中…'], ['unclear', '发送结果待核对']] as const)('locks the row that is %s in the first place', (state, status) => {
    const { view, updateQueue, rowOf, press, drag } = openStrip({ handedOver: { a: state } })
    expect(rowOf('a').textContent).toContain(status)
    expect([...rowOf('a').querySelectorAll('button')].every(button => button.disabled)).toBe(true)
    press(rowOf('a'))
    drag(140)
    expect(view.container.querySelector('[data-queue-place]')).toBeNull()
    fireEvent.pointerUp(window, { pointerId: 1 })
    fireEvent.keyDown(rowOf('b'), { key: 'ArrowUp', altKey: true })
    press(rowOf('c'))
    drag(0)
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(updateQueue).toHaveBeenCalledExactlyOnceWith('c', { kind: 'move', order: ['a', 'b', 'c'], to: 1 })
  })

  it('renders active actions for text and mixed-content rows', () => {
    const snap = snapshotWith([
      row('i-1', '第一条排队消息'),
      row('i-2', null, 'image [image]'),
    ])
    const source = liveSession(snap)
    const { container, getByRole } = render(
      <QueueDock {...kitFor(snap)} useSession={source.useSession} useProjection={source.useProjection} />,
    )
    fireEvent.click(getByRole('button', { name: '2 条排队消息' }))
    expect([...container.querySelectorAll('li')].map(item => item.textContent))
      .toEqual(['第一条排队消息', 'image'])
    expect(container.querySelectorAll('button')).toHaveLength(7)
    expect(container.querySelectorAll('[aria-label="编辑排队消息"]')).toHaveLength(2)
    expect(container.querySelectorAll('[aria-label="删除排队消息"]')).toHaveLength(2)
    expect(container.querySelectorAll('[aria-label="插话发送"]')).toHaveLength(2)
    expect((container.querySelectorAll('[aria-label="编辑排队消息"]')[0] as HTMLButtonElement).disabled).toBe(false)
    expect((container.querySelectorAll('[aria-label="编辑排队消息"]')[1] as HTMLButtonElement).disabled).toBe(false)
  })

  it('renders queued image thumbnails from durable references beside the text preview', async () => {
    const loadImage = vi.fn(() => Promise.resolve('blob:thumb-1'))
    const snap = snapshotWith([imageRow('i-img', 'att-9', '带图消息')])
    const source = liveSession(snap)
    const { container } = render(
      <QueueDock {...kitFor(snap, { loadImage })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    await waitFor(() => {
      expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:thumb-1')
    })
    expect(loadImage).toHaveBeenCalledWith(expect.objectContaining({ attachmentId: 'att-9' }))
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('排队消息图片')
    expect(container.querySelector('li')?.textContent).toBe('带图消息')
  })

  it('renders durable files and images in their original queue order', async () => {
    const loadImage = vi.fn(() => Promise.resolve('blob:mixed'))
    const mixed: UserMessage = {
      id: iid('i-mixed'), role: 'user', source: { kind: 'user' },
      content: [
        {
          type: 'file',
          attachment: { attachmentId: 'file-durable' as never, name: 'report.csv', bytes: 427 },
        },
        {
          type: 'image',
          attachment: {
            attachmentId: 'image-durable' as never,
            mediaType: 'image/png', bytes: 1, width: 1, height: 1,
          },
        },
      ],
    }
    const snap = snapshotWith([mixed])
    const source = liveSession(snap)
    const view = render(<QueueDock {...kitFor(snap, { loadImage })} useSession={source.useSession} useProjection={source.useProjection} />)
    await waitFor(() => { expect(view.container.querySelector('img')).not.toBeNull() })
    const group = view.getByLabelText('排队文件 report.csv').parentElement
    expect(group?.children).toHaveLength(2)
    expect(group?.children[0]?.getAttribute('aria-label')).toBe('排队文件 report.csv')
    expect(group?.children[1]?.tagName).toBe('IMG')
  })

  it('keeps the empty thumbnail placeholder when the image read fails', async () => {
    const loadImage = vi.fn(() => Promise.reject(new Error('read denied')))
    const snap = snapshotWith([imageRow('i-broken', 'att-x')])
    const source = liveSession(snap)
    const { container } = render(
      <QueueDock {...kitFor(snap, { loadImage })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    await act(async () => { await Promise.resolve() })
    expect(loadImage).toHaveBeenCalled()
    expect(container.querySelector('img')).toBeNull()
  })

  it('ignores a thumbnail resolution landing after unmount', async () => {
    let resolveUrl: ((url: string) => void) | undefined
    const loadImage = vi.fn(() => new Promise<string>((resolve) => { resolveUrl = resolve }))
    const snap = snapshotWith([imageRow('i-late', 'att-late')])
    const source = liveSession(snap)
    const { unmount } = render(
      <QueueDock {...kitFor(snap, { loadImage })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    unmount()
    await act(async () => {
      resolveUrl?.('blob:late')
      await Promise.resolve()
    })
    expect(loadImage).toHaveBeenCalledTimes(1)
  })

  it('removes the addressed row', async () => {
    const snap = snapshotWith([row('i-1', 'one'), row('i-2', 'two')])
    const source = liveSession(snap)
    const updateQueue = vi.fn(() => Promise.resolve())
    const { getAllByLabelText, getByRole } = render(
      <QueueDock {...kitFor(snap, { updateQueue })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    fireEvent.click(getByRole('button', { name: '2 条排队消息' }))
    fireEvent.click(getAllByLabelText('删除排队消息')[0]!)
    await waitFor(() => {
      expect(updateQueue).toHaveBeenCalledWith(iid('i-1'), { kind: 'remove' })
    })
  })

  it('strictly steers complete row content only while the agent is running', async () => {
    const running = snapshotWith([row('i-steer', null, 'image [image]')])
    const source = liveSession(running)
    const updateQueue = vi.fn(() => Promise.resolve())
    const rendered = render(
      <QueueDock {...kitFor(running, { updateQueue })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    const button = rendered.getByLabelText('插话发送')
    expect(button).toHaveProperty('disabled', false)
    fireEvent.click(button)
    await waitFor(() => {
      expect(updateQueue).toHaveBeenCalledWith(iid('i-steer'), { kind: 'steer' })
    })

    act(() => { source.push({ ...running, running: false }) })
    expect(rendered.getByLabelText('插话发送')).toHaveProperty('disabled', true)
    expect(rendered.getByLabelText('插话发送').getAttribute('title')).toBe('仅运行中可插话发送')
  })

  it('steers nothing while a request waits for the user', () => {
    const running = snapshotWith([row('i-wait', 'later')])
    const source = liveSession(running)
    const pendingInteraction = { key: 'approval:1', kind: 'approval', sessionId: SID } as SessionStatus['pendingInteraction']
    const statuses: SessionStatusSnapshot = new Map([[SID, {
      running: true, pendingInteraction, completionUnread: false, completionFailed: false,
    }]])
    const { getByLabelText } = render(
      <QueueDock {...kitFor(running)} useSession={source.useSession} useProjection={source.useProjection}
        useSessionStatus={bindSnapshotSelector(createSnapshotStore(statuses))} />,
    )
    const button = getByLabelText('插话发送')
    expect(button).toHaveProperty('disabled', true)
    expect(button.getAttribute('title')).toBe('先处理上面等你的那件事，才能插话')
  })

  it('renders ordinary queue actions for a continuable child', () => {
    const snap = {
      ...snapshotWith([row('i-subagent', 'pending child follow-up')]),
      subagent: {
        address: {
          parentSessionId: 'parent' as SessionId,
          childSessionId: SID,
          mode: 'continuable' as const,
        },
      },
    }
    const source = liveSession(snap)
    const view = render(
      <QueueDock {...kitFor(snap)} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    expect(view.getByText('pending child follow-up')).toBeTruthy()
    expect(view.getByLabelText('编辑排队消息')).toBeTruthy()
    expect(view.getByLabelText('删除排队消息')).toBeTruthy()
    expect(view.getByLabelText('插话发送')).toBeTruthy()
  })

  it('keeps a one-shot child Queue read-only', () => {
    const snap = {
      ...snapshotWith([row('i-subagent', 'pending child follow-up')]),
      subagent: {
        address: {
          parentSessionId: 'parent' as SessionId,
          childSessionId: SID,
          mode: 'one-shot' as const,
        },
      },
    }
    const source = liveSession(snap)
    const view = render(
      <QueueDock {...kitFor(snap)} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    expect(view.getByText('pending child follow-up')).toBeTruthy()
    expect(view.queryByLabelText('编辑排队消息')).toBeNull()
    expect(view.queryByLabelText('删除排队消息')).toBeNull()
    expect(view.queryByLabelText('插话发送')).toBeNull()
  })

  it('keeps the row and reports a genuine steer failure', async () => {
    const snap = snapshotWith([row('i-steer-race', 'pending steer')])
    const source = liveSession(snap)
    const notify = vi.fn()
    const updateQueue = vi.fn(() => Promise.reject(new Error('transport failed')))
    const { getByLabelText, getByText } = render(
      <QueueDock {...kitFor(snap, { updateQueue, notify })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    fireEvent.click(getByLabelText('插话发送'))
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith(
        'error',
        '插话发送失败，请重试。',
      )
    })
    expect(getByText('pending steer')).toBeTruthy()
  })

  it('keeps the row and surfaces a notice when an operation loses the claim race', async () => {
    const snap = snapshotWith([row('i-race', 'pending')])
    const source = liveSession(snap)
    const notify = vi.fn()
    const updateQueue = vi.fn(() => Promise.reject(new Error('not found')))
    const { getByLabelText, getByText } = render(
      <QueueDock {...kitFor(snap, { updateQueue, notify })} useSession={source.useSession} useProjection={source.useProjection} />,
    )

    fireEvent.click(getByLabelText('删除排队消息'))
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith('error', '删除失败：这条消息可能已经开始发送。')
    })
    expect(getByText('pending')).toBeTruthy()
  })

  it('follows authoritative retirement back to null', () => {
    const snap = snapshotWith([row('i-1', '在场')])
    const source = liveSession(snap)
    const { container } = render(<QueueDock {...kitFor(snap)} useSession={source.useSession} useProjection={source.useProjection} />)
    expect(container.textContent).toContain('在场')
    act(() => { source.push(snapshotWith([])) })
    expect(container.innerHTML).toBe('')
  })

  it('registers as the terminal composer-context entry', () => {
    expect(queueDockEntry.name).toBe('conversation-queue-dock')
    expect(queueDockEntry.inject).toEqual(['slots', 'conversation', 'sessions', 'uiConversation'])
    const register = vi.fn(() => () => undefined)
    const inject = vi.fn((_name: string, callback: () => () => void) => callback())
    queueDockEntry.apply({ slots: { inject, register } } as never)
    expect(inject).toHaveBeenCalledWith('conversation.input.dock', expect.any(Function))
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'conversation.input.dock', id: 'queue', order: 20 }),
      QueueDock,
    )
  })

})
