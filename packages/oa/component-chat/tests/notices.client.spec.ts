/** What a conversation tells the user through the notices (E6, S11 2.1), and answering it from a notice. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { PendingApproval } from '@deepseek-ai/dsh-client-ui-approval/src/client/contract/slots.ts'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { PendingQuestion } from '@deepseek-ai/dsh-client-ui-user-questions/src/client/contract/slots.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { NoticeActionEvent, NoticeChannel } from '@openatelier/notices/client/contract'
import { ChatNotices, type ChatNoticeCopy } from '../src/client/notices.ts'

afterEach(() => { vi.restoreAllMocks() })

const SESSION = brandString<SessionId>('s1')
const IDLE: SessionStatus = { running: false, pendingInteraction: undefined, completionUnread: false, completionFailed: false }
const COPY: ChatNoticeCopy = {
  listed: { approval: '等你批准', question: '问你问题', error: '出错停住', replied: '回了话', repliedDetail: '正在看的那个对话不提醒' },
  replied: '回了话', approval: '等你批准', question: '问你', error: '出错停下', goApprove: '去批准', goAnswer: '去回答',
  allowOnce: '允许一次', reject: '不行',
  allowedOnce: '已允许一次', rejected: '已拒绝', answered: '已回答',
}

function recordingChannel() {
  let press: ((event: NoticeActionEvent) => void) | undefined
  const channel = {
    registerKind: vi.fn<NoticeChannel['registerKind']>(() => () => {}),
    post: vi.fn<NoticeChannel['post']>(),
    update: vi.fn<NoticeChannel['update']>(),
    withdraw: vi.fn<NoticeChannel['withdraw']>(),
    resolve: vi.fn<NoticeChannel['resolve']>(),
    onAction: vi.fn<NoticeChannel['onAction']>((handler) => {
      press = handler
      return () => {}
    }),
  } satisfies NoticeChannel
  return { channel, press: (event: NoticeActionEvent) => { press?.(event) } }
}

function following() {
  const table = createSnapshotStore<SessionStatusSnapshot>(new Map())
  const { channel, press } = recordingChannel()
  let updatedAt = 42
  const notices = new ChatNotices(channel, {
    table, titleOf: () => '登录接口重构', updatedAtOf: () => updatedAt,
    approvalSummary: pending => pending.reason ?? pending.toolName, copy: () => COPY,
  })
  const stop = notices.follow()
  const set = (status: Partial<SessionStatus>) => { table.set(new Map([[SESSION, { ...IDLE, ...status }]])) }
  return { channel, press, set, stop, touch: (at: number) => { updatedAt = at } }
}

describe('what a conversation posts', () => {
  it('registers its four kinds, posts a reply once, and the same reply again after a restart is the same notice', () => {
    const { channel, set } = following()
    expect(channel.registerKind.mock.calls.map(([kind]) => [kind.kind, kind.level, kind.tone])).toEqual([
      ['chat.replied', 'info', 'primary'], ['chat.approval', 'action', 'attention'],
      ['chat.question', 'action', 'attention'], ['chat.error', 'action', 'danger'],
    ])
    set({ completionUnread: true })
    set({ completionUnread: true, running: false })
    expect(channel.post.mock.calls.map(([post]) => post)).toEqual([
      { id: 'replied/s1/42', kind: 'chat.replied', title: '登录接口重构', about: { sessionId: 's1' } },
    ])
  })

  it('posts a run stopped on an error as needing the user, and resolves it once the error is seen', () => {
    const { channel, set } = following()
    set({ completionUnread: true, completionFailed: true })
    expect(channel.post).toHaveBeenCalledWith({ id: 'error/s1/42', kind: 'chat.error', title: '登录接口重构', about: { sessionId: 's1' } })
    expect(channel.post).toHaveBeenCalledTimes(1)
    set({})
    expect(channel.resolve).toHaveBeenCalledWith('error/s1/42')
  })

  it('posts the same Session failing again as a new notice, and resolves each one (审查 4.1)', () => {
    const { channel, set, touch } = following()
    set({ completionFailed: true })
    set({})
    touch(77)
    set({ completionFailed: true })
    expect(channel.post.mock.calls.map(([post]) => post.id)).toEqual(['error/s1/42', 'error/s1/77'])
    set({})
    expect(channel.resolve.mock.calls.map(([id]) => id)).toEqual(['error/s1/42', 'error/s1/77'])
  })
})

describe('an approval', () => {
  it('is posted with its two buttons, and allowing it from the notice answers the card’s request and says so', async () => {
    const { channel, press, set } = following()
    const pending = new PendingApproval(SESSION, { toolName: 'shell', reason: 'pnpm build && pnpm preview' })
    set({ pendingInteraction: pending })
    const id = `ask/${pending.key}`
    expect(channel.post).toHaveBeenCalledWith({
      id, kind: 'chat.approval', title: '登录接口重构', summary: 'pnpm build && pnpm preview', about: { sessionId: 's1' },
      ask: 'approval', actions: [{ id: 'allow-once', label: '允许一次' }, { id: 'reject', label: '不行' }],
    })
    press({ id, actionId: 'allow-once' })
    await expect(pending.result).resolves.toBe('allowed-once')
    await vi.waitFor(() => { expect(channel.resolve).toHaveBeenCalledWith(id, '已允许一次') })
    set({})
    expect(channel.resolve).toHaveBeenCalledTimes(1)
  })

  it.each([{ command: 'rm -rf notes' }, { caution: '看不到这次调用的参数' }])('has no buttons when only the card shows all that would be allowed: %o', (shown) => {
    const { channel, set } = following()
    const pending = new PendingApproval(SESSION, { toolName: 'exec', reason: '要运行这条命令吗？', ...shown })
    set({ pendingInteraction: pending })
    expect(channel.post).toHaveBeenCalledWith(expect.objectContaining({ id: `ask/${pending.key}`, ask: 'approval', actions: [] }))
  })

  it('is resolved without an outcome when it was answered in a card', () => {
    const { channel, set } = following()
    const pending = new PendingApproval(SESSION, { toolName: 'shell' })
    set({ pendingInteraction: pending })
    set({})
    expect(channel.resolve).toHaveBeenCalledWith(`ask/${pending.key}`, undefined)
  })
})

describe('a question', () => {
  const choose = { id: 'q', question: '用哪个数据库？', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }

  it('turns the choices of one question into buttons and answers with the one pressed', async () => {
    const { channel, press, set } = following()
    const pending = new PendingQuestion(SESSION, [choose])
    const answer = vi.spyOn(pending, 'answer').mockResolvedValue(undefined)
    set({ pendingInteraction: pending })
    const id = `ask/${pending.key}`
    expect(channel.post).toHaveBeenCalledWith({
      id, kind: 'chat.question', title: '登录接口重构', about: { sessionId: 's1' }, ask: 'question', summary: '用哪个数据库？',
      actions: [{ id: 'option/0', label: 'Postgres' }, { id: 'option/1', label: 'SQLite' }],
    })
    press({ id, actionId: 'option/1' })
    expect(answer).toHaveBeenCalledWith({ answers: [{ id: 'q', selected: ['SQLite'] }] })
    await vi.waitFor(() => { expect(channel.resolve).toHaveBeenCalledWith(id, '已回答') })
  })

  it('gives a button to each of 4 choices, and none to 5, which are answered in the card', () => {
    const { channel, set } = following()
    const labels = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `选项 ${String(index + 1)}` }))
    set({ pendingInteraction: new PendingQuestion(SESSION, [{ ...choose, options: labels(4) }]) })
    expect(channel.post.mock.calls.at(-1)?.[0].actions?.map(action => action.id)).toEqual(['option/0', 'option/1', 'option/2', 'option/3'])
    set({ pendingInteraction: new PendingQuestion(SESSION, [{ ...choose, options: labels(5) }]) })
    expect(channel.post.mock.calls.at(-1)?.[0].actions).toEqual([])
  })

  it('has no buttons when it is several questions or picks several, and stays open when answering fails', async () => {
    const { channel, press, set } = following()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending = new PendingQuestion(SESSION, [{ ...choose, multiSelect: true }])
    set({ pendingInteraction: pending })
    expect(channel.post.mock.calls.at(-1)?.[0].actions).toEqual([])
    const single = new PendingQuestion(SESSION, [choose])
    set({ pendingInteraction: single })
    press({ id: `ask/${single.key}`, actionId: 'option/0' })
    await vi.waitFor(() => { expect(errors).toHaveBeenCalled() })
    expect(channel.resolve).not.toHaveBeenCalledWith(`ask/${single.key}`, '已回答')
  })
})
