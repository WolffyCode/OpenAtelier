// @vitest-environment jsdom
/** The card composer takes the composer view only inside an embedded card; every other occurrence keeps DSH's view. */
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerModel, ComposerRegistry, Snapshot } from '@openatelier/chat-composer-model'
import { ComposerView } from '../src/client/composer/ComposerView.tsx'
import { ComposerHostContext, type ComposerHost } from '../src/client/composer/host.ts'

vi.mock('@deepseek-ai/dsh-client-ui-conversation/client', () => ({
  DraftEditor: () => <div data-testid="draft" />,
  InputBarView: () => <div data-testid="dsh-view" />,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** A registry whose models report a fixed readiness and record their disposal. */
function registry(overrides: Partial<Snapshot> = {}) {
  const disposed = vi.fn()
  const snapshot: Partial<Snapshot> = {
    readiness: 'ready', switches: [], clis: [], phase: 'draft', picker: null,
    location: { host: null, project: null, hosts: [], groups: [], canChange: false }, quickStarts: [], ...overrides }
  const opened = vi.fn((_binding: SessionBinding, _instance: string): ComposerModel => ({
    onLocationRequest: () => () => {},
    getSnapshot: () => snapshot as Snapshot,
    subscribe: () => () => {},
    dispose: disposed, toggle: vi.fn(), close: vi.fn(), manage: vi.fn(), pick: vi.fn(), pickerKey: () => false,
    setWorkspace: vi.fn(),
    selectMode: vi.fn(), showModes: vi.fn(), selectProject: vi.fn(),
    chooseOtherDirectory: vi.fn(), applyQuickStart: vi.fn(),
    cancelSwitch: vi.fn(), retrySwitch: vi.fn(),
    refresh: () => Promise.resolve(), allowances: () => Promise.resolve([]), setSwitch: vi.fn(),
  }))
  const composers: ComposerRegistry = {
    holds: { getSnapshot: () => new Map(), subscribe: () => () => {} },
    open: opened, lockForDirectory: vi.fn(), carry: vi.fn(), dispose: vi.fn(),
  }
  return { composers, opened, disposed }
}

const binding = {} as SessionBinding
function bar(occurrence: ComposerBarViewProps['occurrence']) {
  const props: Partial<Parameters<typeof ComposerView>[0]> = {
    renderSlot: name => <button type="button">{name}</button>, occurrence, cardRef: { current: null }, draft: {} as ComposerBarViewProps['draft'],
    attachments: {
      attachments: [], uploads: {}, canAcceptDrop: false, onAddFiles: vi.fn(),
      onRemoveAttachment: vi.fn(), onRetryFile: vi.fn(), uploadFailureText: vi.fn(),
    },
    filePicker: { enabled: true, pick: () => {} }, renderChild: () => null,
    primary: { kind: 'stop', label: '停止', disabled: false, onPress: () => {} },
  }
  return props as Parameters<typeof ComposerView>[0]
}

it('keeps DSH\'s view without a card around it', () => {
  render(<ComposerView {...bar('embedded')} />)
  expect(screen.getByTestId('dsh-view')).toBeTruthy()
  expect(document.querySelector('[data-oa-composer]')).toBeNull()
})

it('keeps DSH\'s view for an occurrence that is not embedded, even inside a card', () => {
  const { composers, opened } = registry()
  const host: ComposerHost = { composers, binding, forge: { search: vi.fn(), attach: vi.fn(), lookup: vi.fn() }, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1', directoryGiven: vi.fn(), directoryRegistered: vi.fn() }
  render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('main')} /></ComposerHostContext.Provider>)
  expect(document.querySelector('[data-oa-composer]')).toBeNull()
  expect(opened).not.toHaveBeenCalled()
})

const away: Snapshot['clis'][number] = { id: 'claude-code', label: 'Claude', isSelected: false, isDisabled: true, problem: '连不上' }

it('forgets a failed check once every CLI can be used', () => {
  const { problem: _, ...back } = away
  const host: ComposerHost = {
    composers: registry({ error: { kind: 'refresh', message: '上一次的还没退完' }, clis: [{ ...back, isDisabled: false }] }).composers,
    binding, forge: { search: vi.fn(), attach: vi.fn(), lookup: vi.fn() }, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1', directoryGiven: vi.fn(), directoryRegistered: vi.fn(),
  }
  render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('embedded')} /></ComposerHostContext.Provider>)
  expect(screen.queryByText('上一次的还没退完')).toBeNull()
})

it.each([
  [{ isChangingDirectory: true }, '正在换文件夹'],
  [{ error: { kind: 'mode' as const, message: '计划模式未切换，请重试' } }, '计划模式未切换，请重试'],
  [{ error: { kind: 'refresh' as const, message: '上一次的还没退完' }, clis: [away] }, '上一次的还没退完'],
] as const)('explains a blocked or failed draft action', (state, reason) => {
  const host: ComposerHost = {
    composers: registry(state).composers, binding, forge: { search: vi.fn(), attach: vi.fn(), lookup: vi.fn() }, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1',
    directoryGiven: vi.fn(), directoryRegistered: vi.fn(),
  }
  render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('embedded')} /></ComposerHostContext.Provider>)
  expect(screen.getByText(reason)).toBeTruthy()
})

it('puts a notice away once there was time to read it, and one that has to be seen only when the user closes it', () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const host: ComposerHost = {
    composers: registry().composers, binding, forge: { search: vi.fn(), attach: vi.fn(), lookup: vi.fn() }, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1', directoryGiven: vi.fn(), directoryRegistered: vi.fn(),
  }
  const dismissNotice = vi.fn()
  const show = (notice: ComposerBarViewProps['notice']) => (
    <ComposerHostContext.Provider value={host}><ComposerView {...bar('embedded')} notice={notice} dismissNotice={dismissNotice} /></ComposerHostContext.Provider>
  )
  const view = render(show({ level: 'info', text: '目录加好了', seq: 1 }))
  expect(screen.getByRole('status').textContent).toBe('目录加好了')
  act(() => { vi.advanceTimersByTime(6000) })
  expect(dismissNotice).toHaveBeenCalledOnce()
  view.rerender(show({ level: 'error', text: '计划的意见没送到', seq: 2, until: 'seen' }))
  act(() => { vi.advanceTimersByTime(600_000) })
  screen.getByRole('alert').click()
  expect(dismissNotice).toHaveBeenCalledOnce()
  screen.getByRole('button', { name: '关闭提示' }).click()
  expect(dismissNotice).toHaveBeenCalledTimes(2)
})

it('opens the card\'s own model under its instance and releases it with the view', () => {
  const { composers, opened, disposed } = registry()
  const host: ComposerHost = { composers, binding, forge: { search: vi.fn(), attach: vi.fn(), lookup: vi.fn() }, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1', directoryGiven: vi.fn(), directoryRegistered: vi.fn() }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const view = render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('embedded')} /></ComposerHostContext.Provider>)
  const root = document.querySelector('[data-oa-composer]')
  expect(screen.getByRole('button', { name: '选择项目' })).toBeTruthy()
  expect(screen.getByRole('heading').textContent).toMatch(/早上好|中午好|下午好|晚上好|夜深了/u)
  expect(root?.getAttribute('data-oa-composer-instance')).toBe('tab-1')
  expect(root?.getAttribute('data-oa-composer-ready')).toBe('ready')
  expect(opened).toHaveBeenCalledWith(binding, 'tab-1')
  expect(screen.getByRole('button', { name: '停止' }).hasAttribute('disabled')).toBe(false)
  expect(screen.queryByTestId('dsh-view')).toBeNull()
  view.unmount()
  expect(disposed).toHaveBeenCalledOnce()
})

it('puts what other plugins offer to begin with on the strip of an empty conversation only', () => {
  const show = (overrides: Partial<Snapshot>) => {
    const host: ComposerHost = {
      composers: registry(overrides).composers, binding, forge: { search: vi.fn(), attach: vi.fn(), lookup: vi.fn() }, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1',
      directoryGiven: vi.fn(), directoryRegistered: vi.fn(),
    }
    return render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('embedded')} /></ComposerHostContext.Provider>)
  }
  const draft = show({ phase: 'draft' })
  expect(screen.getByRole('button', { name: 'oa.chat.beginning' })).toBeTruthy()
  draft.unmount()
  show({ phase: 'idle' })
  expect(screen.queryByText('oa.chat.beginning')).toBeNull()
})
