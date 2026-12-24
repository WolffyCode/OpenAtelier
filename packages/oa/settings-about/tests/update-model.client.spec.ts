/** What the user does about updates, over an updater that answers as the desktop's does. */
import { expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientReleaseChange } from '@deepseek-ai/dsh-client-modules/client'
import type { DesktopUpdateControls, DesktopUpdateDetails } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { Interruptions } from '@openatelier/settings-host/client/restart'
import { UpdateModel } from '../src/client/update-model.ts'

const NOTHING: Interruptions = { chats: [], terminals: [] }

function mount(first: DesktopUpdateDetails, names: Interruptions = NOTHING) {
  let state = first
  let push = (_state: DesktopUpdateDetails): void => {}
  const set = (next: Partial<DesktopUpdateDetails>): void => {
    state = { source: 'feed', phase: 'idle', ...next }
    push(state)
  }
  const bridge = {
    status: vi.fn(() => Promise.resolve(state)), open: vi.fn(() => Promise.resolve()), check: vi.fn(() => Promise.resolve(state)),
    download: vi.fn((_version: string) => Promise.resolve()), cancelDownload: vi.fn(() => Promise.resolve()),
    install: vi.fn((_version: string, _mayInterrupt: boolean): Promise<'interrupts' | 'settled'> => Promise.resolve('settled')),
    revealApplication: vi.fn(() => Promise.resolve()),
    subscribe: (listener: typeof push) => { push = listener; return () => { push = () => {} } },
  } satisfies DesktopUpdateControls
  const interruptions = createSnapshotStore(names)
  const model = new UpdateModel({ bridge, mismatch: createSnapshotStore<ClientReleaseChange | undefined>(undefined), interruptions })
  model.follow()
  return { bridge, model, set, interruptions, kind: () => model.view.getSnapshot().state.kind }
}

it('asks the feed when the page opens, and shows a check that failed', async () => {
  const { bridge, model, kind } = mount({ source: 'feed', phase: 'idle' })
  model.open()
  expect(kind()).toBe('checking')
  await vi.waitFor(() => { expect(kind()).toBe('current') })
  expect(bridge.check).toHaveBeenCalledOnce()
  bridge.check.mockResolvedValueOnce({ source: 'feed', phase: 'error', failure: 'check-network' })
  model.check()
  await vi.waitFor(() => { expect(model.view.getSnapshot().state).toEqual({ kind: 'check-failed', why: 'network' }) })
})

it('asks nothing for a build without a feed, nor while a version waits', async () => {
  const own = mount({ source: 'none', phase: 'idle' })
  own.model.open()
  await vi.waitFor(() => { expect(own.kind()).toBe('own-build') })
  const waiting = mount({ source: 'feed', phase: 'available', version: '0.1.0' })
  waiting.model.open()
  await vi.waitFor(() => { expect(waiting.kind()).toBe('available') })
  await waiting.bridge.status.mock.results.at(-1)?.value
  expect(own.bridge.check).not.toHaveBeenCalled()
  expect(waiting.bridge.check).not.toHaveBeenCalled()
  waiting.model.download()
  expect(waiting.bridge.download).toHaveBeenCalledExactlyOnceWith('0.1.0')
})

it('restarts at once when nothing would stop, and otherwise only after the user agrees', async () => {
  const free = mount({ source: 'feed', phase: 'ready', version: '0.1.0' })
  await vi.waitFor(() => { expect(free.kind()).toBe('ready') })
  free.model.restart()
  expect(free.bridge.install).toHaveBeenCalledExactlyOnceWith('0.1.0', false)
  const busy = mount({ source: 'feed', phase: 'ready', version: '0.1.0' }, { chats: ['Login'], terminals: [] })
  await vi.waitFor(() => { expect(busy.kind()).toBe('ready') })
  busy.model.restart()
  expect(busy.model.view.getSnapshot().question).toEqual({ version: '0.1.0', hasUnnamedWork: false })
  busy.model.dismiss()
  expect(busy.model.view.getSnapshot().question).toBeUndefined()
  expect(busy.bridge.install).not.toHaveBeenCalled()
  busy.model.restart()
  // Work that ends meanwhile does not restart by itself.
  busy.interruptions.set(NOTHING)
  expect(busy.bridge.install).not.toHaveBeenCalled()
  busy.model.confirm()
  expect(busy.bridge.install).toHaveBeenCalledExactlyOnceWith('0.1.0', true)
})

it('asks when the application finds work this window does not know, before or under the lock', async () => {
  const { bridge, model, set, kind } = mount({ source: 'feed', phase: 'ready', version: '0.1.0' })
  await vi.waitFor(() => { expect(kind()).toBe('ready') })
  bridge.install.mockResolvedValueOnce('interrupts')
  model.restart()
  await vi.waitFor(() => { expect(model.view.getSnapshot().question?.hasUnnamedWork).toBe(true) })
  model.dismiss()
  bridge.install.mockImplementationOnce(() => {
    set({ phase: 'error', failure: 'tasks-changed', version: '0.1.0' })
    return Promise.resolve('settled')
  })
  model.restart()
  await vi.waitFor(() => { expect(model.view.getSnapshot().question?.hasUnnamedWork).toBe(true) })
  expect(kind()).toBe('ready')
})

it('reads the updater again when it refuses', async () => {
  const { bridge, model, kind } = mount({ source: 'feed', phase: 'available', version: '0.1.0' })
  await vi.waitFor(() => { expect(kind()).toBe('available') })
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  bridge.download.mockRejectedValueOnce(new Error('stale'))
  bridge.status.mockResolvedValueOnce({ source: 'feed', phase: 'available', version: '0.2.0' })
  model.download()
  await vi.waitFor(() => { expect(model.view.getSnapshot().state).toMatchObject({ offer: { version: '0.2.0' } }) })
  expect(report).toHaveBeenCalledOnce()
})
