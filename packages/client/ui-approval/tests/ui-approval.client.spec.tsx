// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeOf } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalCard } from '../src/client/ApprovalCard.tsx'
import { ApprovalWarning } from '../src/client/ApprovalWarning.tsx'
import { createDocumentPortal } from '@deepseek-ai/dsh-client-ui-renderer/src/client/document-portal.tsx'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ApprovalPanel } from '../src/client/ApprovalPanel.tsx'
import type { ApprovalCardInput, ApprovalComposerProps, ApprovalInjected } from '../src/client/contract/slots.ts'
import { PendingApproval } from '../src/client/contract/slots.ts'
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

type ApprovalListener = (
  this: Context,
  request: {
    toolName: string
    callId?: string
    reason?: string
    displayReason?: PendingApproval['displayReason']
    signal?: AbortSignal
  },
  next: () => Promise<'unavailable'>,
) => Promise<unknown>

interface PluginBench {
  readonly ctx: Context
  readonly listener: ApprovalListener
  readonly pending: { getSnapshot(): readonly PendingApproval[] }
  readonly registerPendingInteraction: ReturnType<typeof vi.fn>
  readonly disposeSlot: ReturnType<typeof vi.fn>
  readonly disposeLocale: ReturnType<typeof vi.fn>
  readonly register: ReturnType<typeof vi.fn>
  readonly injectSlot: ReturnType<typeof vi.fn>
  readonly shortcuts: ReturnType<typeof vi.fn<(entry: { label: () => string }) => () => void>>
  releasePending(): Promise<void>
  registration(): {
    options: {
      select(props: { pendingInteraction: PendingApproval | undefined }): PendingApproval | null
      inject(): ApprovalInjected
    }
    component: unknown
  }
}

async function setupPlugin(): Promise<PluginBench> {
  const ctx = new Context()
  let listener: ApprovalListener | undefined
  let registration: {
    options: {
      select(props: { pendingInteraction: PendingApproval | undefined }): PendingApproval | null
      inject(): ApprovalInjected
    }
    component: unknown
  } | undefined
  const disposeSlot = vi.fn()
  const disposeLocale = vi.fn()
  const pending = new Map<PendingApproval, () => Promise<void>>()
  const registerPendingInteraction = vi.fn((_precedence: (value: PendingApproval) => number) => (
    value: PendingApproval,
    delegate: () => Promise<void>,
  ) => {
    _precedence(value)
    pending.set(value, delegate)
    return () => { pending.delete(value) }
  })
  const register = vi.fn((
    options: NonNullable<typeof registration>['options'],
    component: unknown,
  ) => {
    registration = { options, component }
    return disposeSlot
  })
  const injectSlot = vi.fn((_name: string, mount: () => () => void) => {
    const dispose = ctx.effect(() => mount())
    return () => { void dispose() }
  })
  ctx.provide('remote', {
    $on: (_event: string, callback: ApprovalListener) => {
      listener = callback
      return () => {}
    },
  } as never)
  ctx.provide('sessions', { scopeOf } as never)
  ctx.provide('uiSession', {
    registerPendingInteraction, pendingInteractionCounts: { getSnapshot: () => new Map(), subscribe: () => () => {} },
  } as never)
  ctx.provide('slots', { inject: injectSlot, register, registerFactory: vi.fn() } as never)
  const shortcuts = vi.fn((entry: { label: () => string }) => { entry.label(); return () => {} })
  ctx.provide('shortcuts', { registerFixed: shortcuts, describeBinding: () => ({ keys: ['↩'] }) } as never)
  ctx.provide('locale', {
    bind: () => (key: string) => key,
    register: vi.fn(() => disposeLocale),
    resolveText: (reason: NonNullable<PendingApproval['displayReason']>) => reason.en,
  } as never)

  const fiber = ctx.plugin({ apply })
  await fiber.await()
  if (listener === undefined) throw new Error('approval listener was not registered')
  return {
    ctx,
    listener,
    pending: { getSnapshot: () => [...pending.keys()] },
    registerPendingInteraction,
    disposeSlot,
    disposeLocale,
    register,
    injectSlot,
    shortcuts,
    async releasePending() {
      const delegates = [...pending.values()]
      pending.clear()
      await Promise.allSettled(delegates.map(delegate => delegate()))
    },
    registration: () => {
      if (registration === undefined) throw new Error('approval slot was not registered')
      return registration
    },
  }
}

/** The renderer's portal into this test document, as a mounted Slot receives it. */
const Portal = createDocumentPortal(document)

const id = (value: string): SessionId => value as SessionId

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('PendingApproval', () => {
  it('resolves once, removes its abort listener, and ignores later abort cleanup', async () => {
    const controller = new AbortController()
    const remove = vi.spyOn(controller.signal, 'removeEventListener')
    const pending = new PendingApproval(id('s1'), {
      toolName: 'bash',
      callId: 'call-1' as ToolCallId,
      reason: 'needs access',
      signal: controller.signal,
    })

    await pending.answer('allowed-once')

    await expect(pending.result).resolves.toBe('allowed-once')
    expect(pending.sessionId).toBe(id('s1'))
    expect(pending.toolName).toBe('bash')
    expect(pending.callId).toBe('call-1')
    expect(pending.reason).toBe('needs access')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(() => { pending.abort(new Error('late')) }).not.toThrow()
    expect(() => { pending.delegate() }).not.toThrow()
    await expect(pending.answer('rejected')).rejects.toThrow(/already settled/)
  })

  it('rejects with an already-aborted signal reason', async () => {
    const controller = new AbortController()
    const reason = new Error('host cancelled')
    controller.abort(reason)

    const pending = new PendingApproval(id('s1'), {
      toolName: 'read',
      signal: controller.signal,
    })

    await expect(pending.result).rejects.toBe(reason)
  })

  it('takes the room of the composer in a short host when it has a caution or changes to read', () => {
    const { signal } = new AbortController()
    const needsRoom = (more: object) => new PendingApproval(id('s1'), { toolName: 'edit', signal, ...more }).needsRoom
    expect(needsRoom({ command: 'ls' })).toBe(false)
    expect(needsRoom({ caution: 'Leaves the sandbox' })).toBe(true)
    expect(needsRoom({ changes: [{ path: 'note.txt', oldText: 'canvas', newText: 'card' }] })).toBe(true)
  })

  it('uses a stable fallback when an abort signal supplies no reason', async () => {
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as AbortSignal

    const pending = new PendingApproval(id('s1'), { toolName: 'read', signal })

    await expect(pending.result).rejects.toThrow('approval request was aborted')
  })

  it('rejects an unanswered request explicitly without an AbortSignal', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'write' })
    const reason = new Error('scope released')

    pending.abort(reason)

    await expect(pending.result).rejects.toBe(reason)
  })

  it('wraps a non-Error answer settlement failure with its cause', async () => {
    const failure = 'resolve failed'
    const completion = Promise.withResolvers<'allowed-once' | 'rejected'>()
    const withResolvers = vi.spyOn(Promise, 'withResolvers').mockImplementationOnce(() => ({
      promise: completion.promise,
      resolve: () => { throw failure },
      reject: completion.reject,
    }))
    const pending = new PendingApproval(id('s1'), { toolName: 'write' })
    withResolvers.mockRestore()

    const settlement = await pending.answer('allowed-once').catch((error: unknown) => error)

    expect(settlement).toBeInstanceOf(Error)
    expect(settlement).toMatchObject({
      message: 'pending approval settlement failed',
      cause: failure,
    })
    completion.resolve('allowed-once')
    await expect(pending.result).resolves.toBe('allowed-once')
  })
})

describe('approval Remote Event consumer', () => {
  it('delegates an event that has no Agent scope', async () => {
    const bench = await setupPlugin()
    const next = vi.fn(() => Promise.resolve<'unavailable'>('unavailable'))

    await expect(bench.listener.call(bench.ctx, { toolName: 'bash' }, next))
      .resolves.toBe('unavailable')
    expect(next).toHaveBeenCalledOnce()
    expect(bench.pending.getSnapshot()).toEqual([])
    expect(bench.register).toHaveBeenCalledOnce()
    expect(bench.shortcuts.mock.calls.map(([entry]) => entry.label())).toEqual(['shortcutAllow', 'shortcutReject'])
  })

  it('publishes one scoped takeover, returns the answer, and keeps stable registrations', async () => {
    const bench = await setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const controller = new AbortController()
    const next = vi.fn(() => Promise.resolve<'unavailable'>('unavailable'))
    const result = bench.listener.call(scope.ctx, {
      toolName: 'bash',
      callId: 'call-1',
      reason: 'needs access',
      displayReason: { en: 'Display reason', zh: '展示原因' },
      signal: controller.signal,
    }, next)
    const pending = bench.pending.getSnapshot()[0]!
    const { options, component } = bench.registration()

    expect(component).toBe(ApprovalPanel)
    expect(pending.displayReason).toEqual({ en: 'Display reason', zh: '展示原因' })
    expect(options.inject().resolveReason(pending.displayReason!)).toBe('Display reason')
    expect(options.select({ pendingInteraction: undefined })).toBeNull()
    expect(options.select({ pendingInteraction: pending })).toBe(pending)
    expect(pending).toMatchObject({
      kind: 'approval',
      sessionId: id('s1'),
      toolName: 'bash',
      callId: 'call-1',
      reason: 'needs access',
    })

    await pending.answer('allowed-once')

    await expect(result).resolves.toBe('allowed-once')
    expect(next).not.toHaveBeenCalled()
    expect(bench.pending.getSnapshot()).toEqual([])
    expect(bench.register).toHaveBeenCalledOnce()
    expect(bench.disposeSlot).not.toHaveBeenCalled()
    await scope.fiber.dispose()
  })

  it('propagates request cancellation after removing the pending object', async () => {
    const bench = await setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const controller = new AbortController()
    const reason = new Error('cancelled by host')
    const result = bench.listener.call(scope.ctx, {
      toolName: 'bash',
      signal: controller.signal,
    }, () => Promise.resolve('unavailable'))
    expect(bench.pending.getSnapshot()).toHaveLength(1)

    controller.abort(reason)

    await expect(result).rejects.toBe(reason)
    expect(bench.pending.getSnapshot()).toEqual([])
    expect(bench.disposeSlot).not.toHaveBeenCalled()
    await scope.fiber.dispose()
  })

  it('delegates an active request when its interaction domain unloads', async () => {
    const bench = await setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const next = vi.fn(() => Promise.resolve<'unavailable'>('unavailable'))
    const result = bench.listener.call(scope.ctx, { toolName: 'bash' }, next)
    expect(bench.pending.getSnapshot()).toHaveLength(1)

    await bench.releasePending()

    await expect(result).resolves.toBe('unavailable')
    expect(next).toHaveBeenCalledOnce()
    expect(bench.pending.getSnapshot()).toEqual([])
    await scope.fiber.dispose()
  })

  it('publishes a scoped request without optional request metadata', async () => {
    const bench = await setupPlugin()
    const scope = createScope(bench.ctx, id('s1'))
    await scope.fiber.await()
    const result = bench.listener.call(scope.ctx, { toolName: 'read' }, () => Promise.resolve('unavailable'))
    const pending = bench.pending.getSnapshot()[0]!

    await pending.answer('rejected')

    await expect(result).resolves.toBe('rejected')
    expect(pending).toMatchObject({ toolName: 'read' })
    expect(pending.callId).toBeUndefined()
    expect(pending.reason).toBeUndefined()
    await scope.fiber.dispose()
  })

  it('asks for a decision that comes from another agent, and rejects when the card is withdrawn', async () => {
    const bench = await setupPlugin()
    const allowed = bench.ctx.approvalRequests.ask(id('s1'), { toolName: 'exec', command: 'pnpm test', description: '/repo' })
    const pending = bench.pending.getSnapshot()[0]!
    expect(pending.sessionId).toBe(id('s1'))
    expect(pending.presentation).toEqual({ command: 'pnpm test', description: '/repo' })
    await pending.answer('allowed-once')
    await expect(allowed).resolves.toEqual({ decision: 'allowed-once' })
    expect(bench.pending.getSnapshot()).toEqual([])

    const withdrawn = bench.ctx.approvalRequests.ask(id('s1'), { toolName: 'exec' })
    const rejection = expect(withdrawn).rejects.toThrow('withdrawn')
    await bench.releasePending()
    await rejection
  })

  it('removes stable registrations with the plugin lifetime', async () => {
    const bench = await setupPlugin()
    await bench.ctx.fiber.dispose()
    expect(bench.disposeSlot).toHaveBeenCalledOnce()
    expect(bench.disposeLocale).toHaveBeenCalledOnce()
  })
})

function panelProps(
  pending: PendingApproval,
  renderSlot: FactoryComponentPropsOf<'conversation.approval.card'>['renderSlot'] = vi.fn(() => null),
  waiting = 1,
): ApprovalComposerProps {
  const messages: Record<string, string> = {
    waiting: 'Waiting',
    'detail.aria': 'Approval details',
    escalation: `Tool ${pending.toolName} asks`,
    reject: 'Reject',
    allow: 'Allow',
    allowOnce: 'Allow once',
    rememberChoice: 'Remember my choice',
    rememberChoiceForApp: 'Remember my choice for this app',
  }
  return {
    matched: pending,
    useWaitingCounts: (select: (counts: ReadonlyMap<SessionId, number>) => number | undefined) =>
      select(new Map([[pending.sessionId, waiting]])),
    renderFactorySlot: (_name: string, input: ApprovalCardInput) => <ApprovalCard {...{ ...input, renderSlot,
      t: (key: string, params?: { count: number }) => messages[key] ?? (params === undefined ? key : `${key} ${String(params.count)}`), useDocumentPortal: () => Portal } as FactoryComponentPropsOf<'conversation.approval.card'>} />,
    resolveReason: (reason: NonNullable<PendingApproval['displayReason']>) => reason.en,
    t: (key: string) => messages[key] ?? key,
  } as ApprovalComposerProps
}

describe('ApprovalPanel', () => {
  it('says how many other requests wait behind it, and nothing for the last one', () => {
    const { unmount } = render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'bash' }), undefined, 3)} />)
    expect(document.querySelector('[data-approval-more]')?.textContent).toBe('more 2')
    unmount()
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'bash' }))} />)
    expect(document.querySelector('[data-approval-more]')).toBeNull()
  })

  it('renders fallback copy without detail and returns rejection', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
    const props = panelProps(pending)
    render(<ApprovalPanel {...props} />)

    expect(screen.getByText('Tool bash asks')).toBeTruthy()
    expect(document.querySelector('[data-approval-key] [data-state="idle"]')).not.toBeNull()
    expect(screen.getByRole('group', { name: 'Approval details' })).toBeTruthy()
    expect(screen.queryByText('pnpm test')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))

    expect(document.querySelector('[data-approval-key]')?.getAttribute('aria-busy')).toBe('true')
    await expect(pending.result).resolves.toBe('rejected')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reject' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' }).disabled).toBe(true)
  })

  it('renders correlated detail and returns allow-once', async () => {
    const pending = new PendingApproval(id('s1'), {
      toolName: 'bash',
      callId: 'call-1' as ToolCallId,
      reason: 'Run this exact command',
    })
    const renderSlot = vi.fn(() => <code>pnpm test</code>)
    render(<ApprovalPanel {...panelProps(pending, renderSlot)} />)

    expect(screen.getByText('Run this exact command')).toBeTruthy()
    expect(screen.getByText('pnpm test')).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledWith('conversation.approval.detail', {
      callId: 'call-1',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }))
    expect(document.querySelector('[data-approval-key] [data-state="ongoing"]')).not.toBeNull()
    expect(document.querySelector('[data-approval-key]')?.getAttribute('aria-busy')).toBe('true')

    await expect(pending.result).resolves.toBe('allowed-once')
  })

  it('shows the whole command once with what it depends on, and can offer refusal alone', async () => {
    const command = 'printf \'%s\\n\' one\nprintf two'
    const pending = new PendingApproval(id('s1'), {
      toolName: 'exec', reason: 'Run this?', command, rejectOnly: true,
      location: { label: 'Started in', path: '/deep/down/repo' }, description: 'May have moved',
    })
    render(<ApprovalPanel {...panelProps(pending)} />)
    expect(screen.getByLabelText('Started in /deep/down/repo').textContent).toBe('Started in/deep/down/repo')
    expect(screen.getByText('/repo')).toBeTruthy()
    expect(screen.getByText('May have moved')).toBeTruthy()
    expect(screen.getAllByText((_text, element) => element?.children.length === 0 && element.textContent === command)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull()
    const settled = vi.fn()
    void pending.result.then(settled)
    const region = screen.getByRole('group', { name: 'Approval details' })
    region.focus()
    fireEvent.keyDown(region, { key: 'Enter' })
    await Promise.resolve()
    expect(settled).not.toHaveBeenCalled()
    fireEvent.keyDown(region, { key: 'Escape' })
    await expect(pending.result).resolves.toBe('rejected')
  })

  it('shows the lines a change to a file takes away and adds', () => {
    const pending = new PendingApproval(id('s1'), {
      toolName: 'edit', reason: 'Change this?', location: { label: 'File', path: '/repo/note.txt' },
      changes: [{ path: 'note.txt', oldText: 'canvas', newText: 'card' }],
    })
    render(<ApprovalPanel {...panelProps(pending)} />)
    const changes = document.querySelector('[data-approval-changes]')
    expect(changes?.textContent).toContain('canvas')
    expect(changes?.textContent).toContain('card')
    expect(screen.getByLabelText('File /repo/note.txt')).toBeTruthy()
  })

  it('allows in the way the user takes, and shows what each lets through', async () => {
    const pending = new PendingApproval(id('s1'), {
      toolName: 'exec', reason: 'Run?', command: 'ls',
      choices: [{ id: 'once', label: 'Once' }, { id: 'always', label: 'Always', detail: 'Bash(ls:*)' }],
    })
    render(<ApprovalPanel {...panelProps(pending)} />)
    const ways = screen.getByRole<HTMLSelectElement>('combobox', { name: 'choices.aria' })
    expect(ways.value).toBe('once')
    expect(screen.queryByText('Bash(ls:*)')).toBeNull()
    fireEvent.change(ways, { target: { value: 'always' } })
    expect(screen.getByText('Bash(ls:*)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    const decision = await pending.result
    expect(pending.answerOf(decision)).toEqual({ decision: 'allowed-once', choiceId: 'always' })
  })

  it('takes the first way unless the user picks another, and asks once more for one that needs it', async () => {
    const choices = [
      { id: 'ask', label: 'Ask' }, { id: 'free', label: 'Free', confirmation: { title: 'Go on without asking?', detail: 'Nothing is asked' } },
    ]
    const first = new PendingApproval(id('s1'), { toolName: 'plan', reason: 'Go?', choices })
    const { unmount } = render(<ApprovalPanel {...panelProps(first)} />)
    const group = screen.getByRole('group')
    group.focus()
    fireEvent.keyDown(group, { key: 'Enter' })
    expect(first.answerOf(await first.result)).toEqual({ decision: 'allowed-once', choiceId: 'ask' })
    unmount()
    const second = new PendingApproval(id('s1'), { toolName: 'plan', reason: 'Go?', choices })
    render(<ApprovalPanel {...panelProps(second)} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'free' } })
    screen.getByRole('group').focus()
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Enter' })
    expect(screen.getByRole('dialog', { name: 'Go on without asking?' }).textContent).toContain('Nothing is asked')
    // Leaving it at that answers nothing, and an Enter pressed too long lands on the way back.
    expect(document.activeElement?.textContent).toBe('cancel')
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(second.answerable).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Allow' }))
    expect(second.answerOf(await second.result)).toEqual({ decision: 'allowed-once', choiceId: 'free' })
  })

  it('opens with the way the request marks, in the order given', async () => {
    const choices = [{ id: 'ask', label: 'Ask' }, { id: 'edits', label: 'Edits', isPreselected: true as const }]
    const pending = new PendingApproval(id('s1'), { toolName: 'plan', reason: 'Go?', choices })
    render(<ApprovalPanel {...panelProps(pending)} />)
    const ways = screen.getByRole<HTMLSelectElement>('combobox')
    expect([ways.value, [...ways.options].map(({ value }) => value)]).toEqual(['edits', ['ask', 'edits']])
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(pending.answerOf(await pending.result)).toEqual({ decision: 'allowed-once', choiceId: 'edits' })
  })

  it('sets the rule a choice adds apart from what the choice means', () => {
    const choices = [{ id: 'always', label: 'Always', detail: 'Later calls are not asked about', rule: 'Bash(npm test:*)' }]
    const { container } = render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), { toolName: 'exec', reason: 'Go?', choices }))} />)
    expect(container.querySelector('[data-approval-lets]')?.textContent).toBe('Later calls are not asked about')
    expect(container.querySelector('[data-approval-rule]')?.textContent).toBe('Bash(npm test:*)')
  })

  it('opens even a short review beside the approval without answering', () => {
    const onOpenDocument = vi.fn()
    const pending = new PendingApproval(id('s1'), { toolName: 'plan', reason: 'Read', document: '# Plan', onOpenDocument })
    render(<ApprovalPanel {...panelProps(pending)} />)
    fireEvent.click(screen.getByRole('button', { name: 'document.open' }))
    expect(onOpenDocument).toHaveBeenCalledOnce()
    expect(pending.answerable).toBe(true)
  })

  it('draws a document and sends the words written to its refusal', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'plan', reason: 'Go?', document: '# The plan', noteLabel: 'What to change' })
    render(<ApprovalPanel {...panelProps(pending)} />)
    expect(screen.getByRole('heading', { name: 'The plan' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'What to change' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'What to change' }), { target: { value: ' Smaller steps ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    const decision = await pending.result
    expect(pending.answerOf(decision)).toEqual({ decision: 'rejected', note: 'Smaller steps' })
  })

  it('sets what the decision gives away apart from what it means', () => {
    const request = { toolName: 'directory', reason: 'Trust it?', caution: 'Hands KEY to ./run', description: 'It holds for every agent' }
    render(<ApprovalPanel {...panelProps(new PendingApproval(id('s1'), request))} />)
    expect(document.querySelector('[data-approval-caution]')?.textContent).toBe('Hands KEY to ./run')
    expect(screen.getByText('It holds for every agent')).toBeTruthy()
  })

  it('takes no approval before the end of the caution was in sight', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'exec', reason: 'Run it?', command: 'ls', caution: 'Runs on\nRuns outside' })
    const answer = vi.spyOn(pending, 'answer')
    render(<ApprovalPanel {...panelProps(pending)} />)
    const body = document.querySelector<HTMLElement>('[data-approval-scroll]')!
    const caution = document.querySelector<HTMLElement>('[data-approval-caution]')!
    // The box is 100 high and holds 200; the caution ends at 90, where the edge still fades.
    for (const [name, value] of [['offsetHeight', 100], ['clientHeight', 100], ['scrollHeight', 200]] as const) {
      Object.defineProperty(body, name, { value })
    }
    vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
    vi.spyOn(caution, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 200, 90 - body.scrollTop))
    const allow = screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' })
    fireEvent.scroll(body)
    expect([allow.disabled, allow.title]).toEqual([true, 'caution.unread'])
    body.focus()
    fireEvent.keyDown(body, { key: 'Enter' })
    expect(answer).not.toHaveBeenCalled()
    body.scrollTop = 40
    fireEvent.scroll(body)
    expect([allow.disabled, allow.title]).toEqual([false, ''])
    // Enter allows on the button alone, by its own click.
    fireEvent.keyDown(body, { key: 'Enter' })
    expect(answer).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(allow, { key: 'Enter' })).toBe(true)
    // It stays read when scrolled back.
    body.scrollTop = 0
    fireEvent.scroll(body)
    fireEvent.click(allow)
    await expect(pending.result).resolves.toBe('allowed-once')
  })

  it('calls allowing what the asker calls it', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'directory', reason: 'Trust it?', allowLabel: 'Trust' })
    render(<ApprovalPanel {...panelProps(pending)} />)
    expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Trust' }))
    await expect(pending.result).resolves.toBe('allowed-once')
  })

  it('keeps the audit reason intact and follows the UI language for presentation copy', () => {
    const pending = new PendingApproval(id('s1'), {
      toolName: 'bash',
      reason: 'audit reason',
      displayReason: { en: 'English explanation', zh: '中文说明' },
    })
    const props = panelProps(pending)
    const view = render(<ApprovalPanel {...props} />)
    expect(screen.getByText('English explanation')).toBeTruthy()
    expect(screen.queryByText('audit reason')).toBeNull()
    view.rerender(<ApprovalPanel {...props} resolveReason={reason => reason['zh']!} />)
    expect(screen.getByText('中文说明')).toBeTruthy()
    expect(pending.reason).toBe('audit reason')
  })

  it.each([['Enter', 'allowed-once'], ['Escape', 'rejected']] as const)(
    'answers the focused container with %s through the pending request', async (key, outcome) => {
      const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
      render(<ApprovalPanel {...panelProps(pending)} />)
      const group = screen.getByRole('group', { name: 'Approval details' })
      group.focus()
      const bubbled = vi.fn()
      window.addEventListener('keydown', bubbled)
      try {
        fireEvent.keyDown(group, { key, code: key })
        await expect(pending.result).resolves.toBe(outcome)
        expect(bubbled).not.toHaveBeenCalled()
        expect(pending.answerable).toBe(false)
      } finally { window.removeEventListener('keydown', bubbled) }
    },
  )

  it('leaves button Enter to its native click and rejects from the reject button', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
    render(<ApprovalPanel {...panelProps(pending)} />)
    const reject = screen.getByRole('button', { name: 'Reject' })
    reject.focus()
    expect(fireEvent.keyDown(reject, { key: 'Enter', code: 'Enter' })).toBe(true)
    expect(pending.answerable).toBe(true)
    // jsdom does not synthesize the browser's native button activation.
    fireEvent.click(reject)
    await expect(pending.result).resolves.toBe('rejected')
  })

  it('ignores unowned input, modified keys, repeats and IME candidate keys', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash', callId: 'call-1' as ToolCallId })
    const renderSlot = () => <input aria-label="Approval input" />
    render(<ApprovalPanel {...panelProps(pending, renderSlot)} />)
    const group = screen.getByRole('group', { name: 'Approval details' })
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter' })
    expect(pending.answerable).toBe(true)
    const input = screen.getByRole('textbox', { name: 'Approval input' })
    input.focus()
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' })
    group.focus()
    expect(fireEvent.keyDown(group, { key: 'Tab', code: 'Tab' })).toBe(true)
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter', ctrlKey: true })
    fireEvent.keyDown(group, { key: 'Escape', code: 'Escape', repeat: true })
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter', isComposing: true })
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter', keyCode: 229 })
    fireEvent.compositionStart(group)
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter' })
    fireEvent.compositionEnd(group)
    fireEvent.keyDown(group, { key: 'Escape', code: 'Escape' })
    expect(pending.answerable).toBe(true)
    fireEvent.keyUp(group, { key: 'Escape', code: 'Escape' })
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter' })
    await expect(pending.result).resolves.toBe('allowed-once')
  })

  it('locks keyboard and click submissions synchronously while the answer is pending', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
    const gate = Promise.withResolvers<undefined>()
    const answer = vi.spyOn(pending, 'answer').mockImplementation(() => gate.promise)
    render(<ApprovalPanel {...panelProps(pending)} />)
    const group = screen.getByRole('group', { name: 'Approval details' })
    group.focus()
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter' })
    fireEvent.keyDown(group, { key: 'Escape', code: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(answer).toHaveBeenCalledExactlyOnceWith('allowed-once', {})
    await act(async () => { gate.resolve(undefined); await gate.promise })
    pending.abort(new Error('test cleanup'))
    await pending.result.catch(() => {})
  })

  it('does not settle an aborted request or let its late rejection unlock its replacement', async () => {
    const first = new PendingApproval(id('s1'), { toolName: 'bash' })
    const gate = Promise.withResolvers<undefined>()
    vi.spyOn(first, 'answer').mockImplementation(() => gate.promise)
    const view = render(<ApprovalPanel {...panelProps(first)} />)
    let group = screen.getByRole('group', { name: 'Approval details' })
    group.focus()
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter' })
    first.abort(new Error('request withdrawn'))
    await first.result.catch(() => {})
    const second = new PendingApproval(id('s1'), { toolName: 'read' })
    view.rerender(<ApprovalPanel {...panelProps(second)} />)
    await act(async () => { gate.reject(new Error('late transport failure')); await gate.promise.catch(() => {}) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reject' }).disabled).toBe(false)
    second.abort(new Error('request withdrawn'))
    await second.result.catch(() => {})
    const answer = vi.spyOn(second, 'answer')
    group = screen.getByRole('group', { name: 'Approval details' })
    group.focus()
    fireEvent.keyDown(group, { key: 'Enter', code: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(answer).not.toHaveBeenCalled()
  })

  it('re-enables actions when answering fails', async () => {
    const pending = new PendingApproval(id('s1'), { toolName: 'bash' })
    vi.spyOn(pending, 'answer').mockRejectedValue(new Error('transport closed'))
    render(<ApprovalPanel {...panelProps(pending)} />)

    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' }).disabled).toBe(true)
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Allow once' }).disabled).toBe(false)
    })
    expect(document.querySelector('[data-approval-key]')?.getAttribute('aria-busy')).toBe('false')
    pending.abort(new Error('test cleanup'))
    await pending.result.catch(() => {})
  })
})

describe('package entries', () => {
  it('declares its service edges and keeps the Host half inert', () => {
    expect(inject).toEqual(['sessions', 'remote', 'uiSession', 'slots', 'locale'])
    expect(() => { nodeApply() }).not.toThrow()
  })
})

it.each(['allow', 'reject', 'rememberAllow', 'rememberReject', 'keyboard', 'keyboardRememberAllow', 'keyboardRememberReject'] as const)(
  'settles a fixed application decision through %s without free text', async (choice) => {
    const onAllow = vi.fn(async () => {}), onReject = vi.fn(async () => {})
    const onAlwaysAllow = vi.fn(async () => {}), onAlwaysReject = vi.fn(async () => {})
    const actions = {
      allow: onAllow, reject: onReject, rememberAllow: onAlwaysAllow, rememberReject: onAlwaysReject,
    }
    render(<ApprovalCard {...{
      requestKey: 'app-approval', title: 'Control this app?', description: 'Only for this task.',
      subject: { name: 'Calculator', ...choice === 'keyboard' ? {} : { icon: 'data:image/png;base64,aWNvbg==' } },
      canAnswer: () => true, onAllow, onReject, remember: { onAllow: onAlwaysAllow, onReject: onAlwaysReject },
      renderSlot: vi.fn(() => null),
      t: (key: string) => ({
        reject: 'Reject', allow: 'Allow',
        rememberChoice: 'Remember my choice',
        rememberChoiceForApp: 'Remember my choice for this app',
      })[key] ?? key, useDocumentPortal: () => Portal,
    } as FactoryComponentPropsOf<'conversation.approval.card'>} />)
    expect(screen.getByText('Calculator')).toBeTruthy()
    if (choice === 'keyboard') expect(document.querySelector('img')).toBeNull()
    else expect(document.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,aWNvbg==')
    expect(screen.queryByRole('textbox')).toBeNull()
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Remember my choice for this app' })
    expect(checkbox.checked).toBe(false)
    if (choice === 'rememberAllow' || choice === 'rememberReject' || choice === 'keyboardRememberAllow' || choice === 'keyboardRememberReject') {
      fireEvent.click(checkbox)
      expect(checkbox.checked).toBe(true)
    }
    const action = ({
      allow: 'allow', reject: 'reject', rememberAllow: 'rememberAllow', rememberReject: 'rememberReject',
      keyboard: 'allow', keyboardRememberAllow: 'rememberAllow', keyboardRememberReject: 'rememberReject',
    } as const)[choice]
    if (choice === 'keyboard' || choice === 'keyboardRememberAllow' || choice === 'keyboardRememberReject') {
      const detail = screen.getByRole('group')
      detail.focus()
      const key = choice === 'keyboardRememberReject' ? 'Escape' : 'Enter'
      fireEvent.keyDown(detail, { key, code: key })
      fireEvent.keyDown(detail, { key, code: key })
    } else {
      const label = choice === 'allow' || choice === 'rememberAllow' ? 'Allow' : 'Reject'
      fireEvent.click(screen.getByRole('button', { name: label }))
      fireEvent.click(screen.getByRole('button', { name: label }))
    }
    await waitFor(() => { expect(actions[action]).toHaveBeenCalledOnce() })
    expect(checkbox.disabled).toBe(true)
    expect(Object.values(actions).filter(callback => callback.mock.calls.length > 0)).toEqual([actions[action]])
  },
)

it('uses generic remember copy without a subject and resets the checkbox on a new request', () => {
  const props = {
    requestKey: 'first-request', title: 'Control this resource?',
    canAnswer: () => true, onAllow: vi.fn(async () => {}), onReject: vi.fn(async () => {}),
    remember: { onAllow: vi.fn(async () => {}), onReject: vi.fn(async () => {}) },
    renderSlot: vi.fn(() => null),
    t: (key: string) => ({ reject: 'Reject', allow: 'Allow', rememberChoice: 'Remember my choice' })[key] ?? key,
    useDocumentPortal: () => Portal,
  } as FactoryComponentPropsOf<'conversation.approval.card'>
  const view = render(<ApprovalCard {...props} />)
  const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Remember my choice' })
  fireEvent.click(checkbox)
  expect(checkbox.checked).toBe(true)
  view.rerender(<ApprovalCard {...props} requestKey="second-request" />)
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Remember my choice' }).checked).toBe(false)
})

it('opens and dismisses risk details without answering the approval', () => {
  const onAllow = vi.fn(async () => {}), onReject = vi.fn(async () => {})
  const props = {
    requestKey: 'risk-approval', title: 'Control this app?',
    warning: { label: 'Risks', title: 'Computer use risks', detail: 'Background control.\n\nAccount restrictions.\n\nStop in DSH.' },
    canAnswer: () => true, onAllow, onReject, renderSlot: () => null, t: (key: string) => key,
    useDocumentPortal: () => Portal,
  } as FactoryComponentPropsOf<'conversation.approval.card'>
  const view = render(<ApprovalCard {...props} />)
  const trigger = screen.getByRole('button', { name: 'Risks' })
  vi.spyOn(trigger, 'matches').mockImplementation(selector => selector === ':focus-visible')
  act(() => { trigger.focus() })
  const dialog = screen.getByRole('dialog', { name: 'Computer use risks' })
  expect([...dialog.querySelectorAll('p')].map(p => p.textContent).join('\n\n')).toBe(props.warning!.detail)
  expect(document.activeElement).toBe(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  act(() => { trigger.focus() })
  fireEvent.keyDown(trigger, { key: 'Enter' })
  expect(onAllow).not.toHaveBeenCalled()
  fireEvent.keyDown(trigger, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Computer use risks' })).toBeNull()
  expect(onReject).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(trigger)
  fireEvent.click(trigger)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('dialog', { name: 'Computer use risks' })).toBeNull()
  fireEvent.click(trigger)
  view.rerender(<ApprovalCard {...props} requestKey="replacement" />)
  expect(screen.queryByRole('dialog', { name: 'Computer use risks' })).toBeNull()
  expect(onAllow).not.toHaveBeenCalled()
  expect(onReject).not.toHaveBeenCalled()
})

it('keeps risk details readable across the pointer gap and after a touch tap', () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })))
  render(<ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />)
  const trigger = screen.getByRole('button', { name: 'Risks' })
  const pointer = (target: Element, type: string, pointerType = 'mouse') => {
    const event = new Event(type, { bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    fireEvent(target, event)
  }
  pointer(trigger, 'pointerover')
  const dialog = screen.getByRole('dialog', { name: 'Computer use risks' })
  expect(document.activeElement).toBe(document.body)
  pointer(trigger, 'pointerout')
  act(() => { vi.advanceTimersByTime(100) })
  pointer(dialog, 'pointerover')
  act(() => { vi.advanceTimersByTime(200) })
  expect(screen.getByRole('dialog', { name: 'Computer use risks' })).toBe(dialog)
  pointer(dialog, 'pointerout')
  act(() => { vi.advanceTimersByTime(200) })
  expect(screen.queryByRole('dialog')).toBeNull()
  pointer(trigger, 'pointerover', 'touch')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(trigger)
  pointer(trigger, 'pointerout', 'touch')
  act(() => { vi.advanceTimersByTime(200) })
  expect(screen.getByRole('dialog', { name: 'Computer use risks' })).toBeTruthy()
})

it('leaves Escape to composition and dismisses risk details when a modal takes focus', () => {
  const onClose = vi.fn()
  const warning = <ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />
  const view = render(warning)
  fireEvent.click(screen.getByRole('button', { name: 'Risks' }))
  fireEvent.compositionStart(document)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Computer use risks' })).toBeTruthy()
  fireEvent.compositionEnd(document)
  fireEvent.keyUp(document, { key: 'Escape' })
  fireEvent.keyDown(document, { key: 'Escape', shiftKey: true })
  expect(screen.getByRole('dialog', { name: 'Computer use risks' })).toBeTruthy()
  view.rerender(<>{warning}<Modal open title="Foreground" closeLabel="Close modal" onClose={onClose} /></>)
  const modal = screen.getByRole('dialog', { name: 'Foreground' })
  expect(screen.queryByRole('dialog', { name: 'Computer use risks' })).toBeNull()
  act(() => { modal.focus() })
  fireEvent.keyDown(modal, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(modal)
  expect(screen.queryByRole('dialog', { name: 'Computer use risks' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Risks' }))
  expect(screen.queryByRole('dialog', { name: 'Computer use risks' })).toBeNull()
  expect(document.activeElement).toBe(modal)
})

it('keeps risk details open for keyboard focus and closes when focus leaves', () => {
  vi.useFakeTimers()
  render(<>
    <ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />
    <button>Outside</button>
  </>)
  const trigger = screen.getByRole('button', { name: 'Risks' })
  const focusVisible = vi.spyOn(trigger, 'matches').mockReturnValue(false)
  act(() => { trigger.focus() })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Computer use risks' })
  vi.spyOn(dialog, 'matches').mockImplementation(selector => selector === ':focus-visible')
  act(() => { dialog.focus() })
  fireEvent.pointerLeave(dialog)
  act(() => { vi.advanceTimersByTime(200) })
  expect(screen.getByRole('dialog')).toBe(dialog)

  focusVisible.mockImplementation(selector => selector === ':focus-visible')
  act(() => { trigger.focus() })
  fireEvent.pointerLeave(trigger)
  act(() => { vi.advanceTimersByTime(200) })
  expect(screen.getByRole('dialog')).toBe(dialog)
  act(() => { screen.getByRole('button', { name: 'Outside' }).focus() })
  expect(screen.queryByRole('dialog')).toBeNull()

  fireEvent.click(trigger)
  act(() => { screen.getByRole('dialog').focus() })
  act(() => { screen.getByRole('dialog').blur() })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('dismisses pointer-focused risk details when the pointer leaves', () => {
  vi.useFakeTimers()
  render(<ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Risks' }))
  const dialog = screen.getByRole('dialog', { name: 'Computer use risks' })
  vi.spyOn(dialog, 'matches').mockReturnValue(false)
  act(() => { dialog.focus() })
  fireEvent.pointerLeave(dialog)
  act(() => { vi.advanceTimersByTime(200) })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('ignores repeated Escape and restores focus when dismissing focused risk details', () => {
  render(<ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />)
  const trigger = screen.getByRole('button', { name: 'Risks' })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Computer use risks' })
  act(() => { dialog.focus() })
  fireEvent.keyDown(dialog, { key: 'Escape', repeat: true })
  expect(screen.getByRole('dialog')).toBe(dialog)
  expect(document.activeElement).toBe(dialog)
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('dismisses hover-open risks when focus moves elsewhere without taking focus on open', () => {
  render(<>
    <button>Before</button>
    <ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />
    <button>After</button>
  </>)
  const before = screen.getByRole('button', { name: 'Before' })
  const after = screen.getByRole('button', { name: 'After' })
  act(() => { before.focus() })
  fireEvent.click(screen.getByRole('button', { name: 'Risks' }))
  expect(document.activeElement).toBe(before)
  expect(screen.getByRole('dialog', { name: 'Computer use risks' })).toBeTruthy()
  act(() => { after.focus() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(after)
})

it.each(['window blur', 'hidden tab'] as const)('dismisses risk details on %s without restoring focus', (reason) => {
  render(<ApprovalWarning Portal={Portal} warning={{ label: 'Risks', title: 'Computer use risks', detail: 'Background control.' }} />)
  const trigger = screen.getByRole('button', { name: 'Risks' })
  fireEvent.click(trigger)
  fireEvent(document, new Event('visibilitychange'))
  expect(screen.getByRole('dialog')).toBeTruthy()
  if (reason === 'window blur') fireEvent(window, new Event('blur'))
  else {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
  }
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(document.body)
  fireEvent(window, new Event('focus'))
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})
