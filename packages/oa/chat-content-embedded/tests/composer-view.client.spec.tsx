// @vitest-environment jsdom
/** The card composer takes the composer view only inside an embedded card; every other occurrence keeps DSH's view. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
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
function registry() {
  const disposed = vi.fn()
  const snapshot: Partial<Snapshot> = {
    readiness: 'ready', switches: [], clis: [], phase: 'draft', picker: null,
    location: { host: null, project: null, hosts: [], groups: [], canChange: false }, quickStarts: [] }
  const opened = vi.fn((_binding: SessionBinding, _instance: string): ComposerModel => ({
    onLocationRequest: () => () => {},
    getSnapshot: () => snapshot as Snapshot,
    subscribe: () => () => {},
    dispose: disposed, toggle: vi.fn(), close: vi.fn(), back: vi.fn(), search: vi.fn(), pick: vi.fn(), pickerKey: () => false,
    setWorkspace: vi.fn(),
    selectMode: vi.fn(), showModes: vi.fn(), selectHost: vi.fn(), selectProject: vi.fn(),
    chooseOtherDirectory: vi.fn(), applyQuickStart: vi.fn(),
    cancelSwitch: vi.fn(), refresh: () => Promise.resolve(), allowances: () => Promise.resolve([]), setSwitch: vi.fn(),
  }))
  return { composers: { open: opened, dispose: vi.fn() } as ComposerRegistry, opened, disposed }
}

const binding = {} as SessionBinding
function bar(occurrence: ComposerBarViewProps['occurrence']) {
  const props: Partial<ComposerBarViewProps> = {
    occurrence, cardRef: { current: null }, draft: {} as ComposerBarViewProps['draft'],
    filePicker: { enabled: true, accept: undefined, onChange: () => {} }, renderChild: () => null,
    primary: { kind: 'stop', label: '停止', disabled: false, onPress: () => {} },
  }
  return props as ComposerBarViewProps
}

it('keeps DSH\'s view without a card around it', () => {
  render(<ComposerView {...bar('embedded')} />)
  expect(screen.getByTestId('dsh-view')).toBeTruthy()
  expect(document.querySelector('[data-oa-composer]')).toBeNull()
})

it('keeps DSH\'s view for an occurrence that is not embedded, even inside a card', () => {
  const { composers, opened } = registry()
  const host: ComposerHost = { composers, binding, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1' }
  render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('main')} /></ComposerHostContext.Provider>)
  expect(document.querySelector('[data-oa-composer]')).toBeNull()
  expect(opened).not.toHaveBeenCalled()
})

it('opens the card\'s own model under its instance and releases it with the view', () => {
  const { composers, opened, disposed } = registry()
  const host: ComposerHost = { composers, binding, openReference: vi.fn(), renderFactorySlot: vi.fn(), instance: 'tab-1' }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const view = render(<ComposerHostContext.Provider value={host}><ComposerView {...bar('embedded')} /></ComposerHostContext.Provider>)
  const root = document.querySelector('[data-oa-composer]')
  expect(root?.getAttribute('data-oa-composer-instance')).toBe('tab-1')
  expect(root?.getAttribute('data-oa-composer-ready')).toBe('ready')
  expect(opened).toHaveBeenCalledWith(binding, 'tab-1')
  expect(screen.getByRole('button', { name: '停止' }).hasAttribute('disabled')).toBe(false)
  expect(screen.queryByTestId('dsh-view')).toBeNull()
  view.unmount()
  expect(disposed).toHaveBeenCalledOnce()
})
