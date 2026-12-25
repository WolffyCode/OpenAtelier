// @vitest-environment jsdom
/** What stands in the place of a composer nobody can use for now, and what a press on it does. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerModel, ComposerRegistry, DraftHold, Hold, Snapshot, StartedHold } from '@openatelier/chat-composer-model'
import type { ComposerHost } from '../src/client/composer/host.ts'
import { ComposerHostContext } from '../src/client/composer/host.ts'
import { ComposerLanguage, zh, type ComposerWords } from '../src/client/composer/locales.ts'
import { followHolds } from '../src/client/held/follow-holds.ts'
import { CliSteps } from '../src/client/held/sign-in.ts'
import { Held, type HeldInjected, type HeldProps } from '../src/client/held/Held.tsx'

afterEach(cleanup)
beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }) })

const session = brandString<SessionId>('s')
const claude = { id: 'claude-code', label: 'Claude', icon: 'claude' }
const words: ComposerWords = (key: keyof typeof zh, params = {}) =>
  Object.entries(params).reduce<string>((text, [name, value]) => text.replace(`{${name}}`, String(value)), zh[key])

/** The slot, the services and one conversation, as `followHolds` has them. */
function setup() {
  const holds = createSnapshotStore<ReadonlyMap<SessionId, Hold>>(new Map())
  const toggle = vi.fn()
  const snapshot: Partial<Snapshot> = { phase: 'idle', picker: null, switches: [], clis: [], error: null }
  const model: Partial<ComposerModel> = {
    getSnapshot: () => snapshot as Snapshot, subscribe: () => () => {}, dispose: () => {}, toggle, close: () => {},
  }
  const composers: Partial<ComposerRegistry> = { holds, open: () => model as ComposerModel }
  const cliSetup = { add: vi.fn(), turnOn: vi.fn(), showProvider: vi.fn(), showCli: vi.fn(), showAdd: vi.fn() }
  const terminal = { canPrefill: (line: string) => line !== 'odd', open: vi.fn(() => Promise.resolve({ status: 'opened' })) }
  const recheck = vi.fn()
  const focus = vi.fn()
  const blocks = new Map<string, unknown>()
  const taken: { select: (props: { sessionId: string }) => object | null; inject: () => HeldInjected }[] = []
  const ctx = {
    get: (name: string) => ({ cliSetup, terminal })[name],
    agentSessions: { recheck, known: createSnapshotStore([]), moves: createSnapshotStore(new Map()) },
    conversation: {
      blocks: {
        storeFor: (id: string) => ({ getSnapshot: () => blocks.get(id) }), set: (id: string, block: unknown) => { blocks.set(id, block) },
      },
      input: { for: () => ({ focus }) },
    },
    slots: {
      register: (entry: (typeof taken)[number]) => {
        taken.push(entry)
        return () => { taken.splice(taken.indexOf(entry), 1) }
      },
    },
  }
  const steps = new CliSteps(ctx as never, holds)
  onTestFinished(() => { steps.dispose() })
  const stop = followHolds(ctx as never, composers as ComposerRegistry, steps, words)
  const host: Partial<ComposerHost> = { composers: composers as ComposerRegistry, binding: { sessionId: session, ctx: {} } as never, instance: 'tab' }
  const hold = (next?: Hold) => { act(() => { holds.set(new Map(next === undefined ? [] : [[session, next]])) }) }
  const show = () => {
    const [entry] = taken
    if (entry === undefined) throw new Error('nothing took the composer over')
    const { hooks: _hooks, ...injected } = entry.inject()
    const props: Partial<HeldProps> = {
      ...injected, sessionId: session, useHolds: select => select(holds.getSnapshot()),
    }
    render(<ComposerLanguage.Provider value={words}>
      <ComposerHostContext.Provider value={host as ComposerHost}><Held {...props as HeldProps} /></ComposerHostContext.Provider>
    </ComposerLanguage.Provider>)
  }
  return { hold, show, stop, taken, blocks, cliSetup, terminal, recheck, focus, toggle }
}

const started = (kind: StartedHold['kind'], more: Partial<StartedHold> = {}): StartedHold =>
  ({ kind, cli: claude, name: 'Claude', supplierId: 'glm', canMove: false, ...more })
const press = (name: string) => { fireEvent.click(screen.getByRole('button', { name })) }
const said = () => screen.getByRole('status').querySelector('p')?.textContent

it('takes over only the conversations that are held, and has nothing sent to one that started', () => {
  const { hold, taken, blocks, stop } = setup()
  expect(taken).toEqual([])
  hold(started('cli-removed'))
  expect(taken.map(({ select }) => [select({ sessionId: 's' }), select({ sessionId: 'other' })])).toEqual([[{}, null]])
  expect(blocks.get('s')).toMatchObject({ acceptsText: true })
  hold()
  expect([taken.length, blocks.get('s')]).toEqual([0, undefined])
  hold({ kind: 'no-cli', steps: [] })
  expect([taken.length, blocks.get('s')]).toEqual([1, undefined])
  stop()
  expect(taken).toEqual([])
})

it.each([
  ['cli-removed', {}, 'Claude已移除，这个对话只能看已移除，只能看', '添加 Claude', 'add', ['claude-code']],
  ['supplier-removed', { name: 'GLM' }, 'GLM这家提供方已移除已移除', '添加提供方', 'showProvider', ['claude-code']],
  ['key-missing', { name: 'GLM' }, 'GLM没填密钥', '去填', 'showProvider', ['claude-code', 'glm']],
] as const)('says of a conversation what is missing and does the one thing about it: %s', (kind, more, text, button, method, given) => {
  const { hold, show, cliSetup } = setup()
  hold(started(kind, more))
  show()
  expect(said()).toBe(text)
  expect(screen.getAllByRole('button')).toHaveLength(1)
  press(button)
  expect(cliSetup[method]).toHaveBeenCalledExactlyOnceWith(...given)
})

it('keeps a long name out of the button, and does not name a provider nobody remembers', () => {
  const { hold, show } = setup()
  hold(started('cli-removed', { cli: { id: 'x', label: '公司内网的 Claude Code（研发二组专用）' } }))
  show()
  expect(screen.getByRole('button').textContent).toBe('添加回来')
  cleanup()
  const { name: _name, ...nameless } = started('supplier-removed')
  hold(nameless)
  show()
  expect(said()).toBe('用的那家提供方已移除')
})

it('opens the picker at the providers where another one takes the conversation', () => {
  const { hold, show, toggle } = setup()
  hold(started('supplier-removed', { canMove: true }))
  show()
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['换一家'])
  press('换一家')
  expect(toggle).toHaveBeenCalledExactlyOnceWith('supplier')
})

it('leaves the sign-in at a terminal\'s prompt, looks for it meanwhile, and gives the keyboard back once it came', async () => {
  vi.useFakeTimers()
  const { hold, show, terminal, cliSetup, recheck, focus, stop } = setup()
  hold(started('signed-out', { signIn: 'claude auth login', canMove: true }))
  show()
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['换一家', '去登录'])
  recheck.mockClear()
  press('去登录')
  expect(terminal.open).toHaveBeenCalledExactlyOnceWith({ from: 'tab', prefill: 'claude auth login' })
  vi.advanceTimersByTime(10_000)
  expect(recheck).toHaveBeenCalledTimes(2)
  const settings = document.createElement('div')
  settings.setAttribute('role', 'dialog')
  document.body.append(settings)
  cleanup()
  hold()
  await vi.advanceTimersByTimeAsync(1000)
  expect(focus).not.toHaveBeenCalled()
  settings.remove()
  await vi.advanceTimersByTimeAsync(1000)
  expect(focus).toHaveBeenCalledExactlyOnceWith('tab')
  expect(cliSetup.showCli).not.toHaveBeenCalled()
  // Where the line cannot be left at a prompt the CLI's page says how.
  hold(started('signed-out', { signIn: 'odd' }))
  show()
  press('去登录')
  expect(cliSetup.showCli).toHaveBeenCalledExactlyOnceWith('claude-code')
  stop()
  vi.useRealTimers()
})

it('offers a new conversation each CLI with the step of its own', () => {
  const { hold, show, cliSetup } = setup()
  const steps: DraftHold['steps'] = [
    { cli: { id: 'ds', label: 'DeepSeek' }, step: 'fillKey', supplierId: 'own' }, { cli: claude, step: 'turnOn' },
    { cli: { id: 'codex', label: 'Codex' }, step: 'install' }, { cli: { id: 'old', label: 'Old' }, step: 'look' },
  ]
  hold({ kind: 'steps-left', steps })
  show()
  expect(screen.getByRole('heading').textContent).toBe('还差一步就能聊')
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['DeepSeek填密钥', 'Claude启用', 'Codex去安装', 'Old去看看'])
  screen.getAllByRole('button').forEach((button) => { fireEvent.click(button) })
  expect([cliSetup.showProvider.mock.calls, cliSetup.turnOn.mock.calls, cliSetup.showCli.mock.calls]).toEqual([[['ds', 'own']], [['claude-code']], [['codex'], ['old']]])
  cleanup()
  hold({ kind: 'no-cli', steps: [{ cli: claude, step: 'add' }] })
  show()
  press('看全部 CLI')
  expect(cliSetup.showAdd).toHaveBeenCalledOnce()
})
