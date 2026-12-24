/** What the user set about notices: changed at once, held until the Host has it, given back when it was not saved. */
import { expect, it, vi } from 'vitest'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { NoticePreferences } from '../src/client/preferences.ts'
import type { OutsideMode } from '../src/settings.ts'

/** A synced field: the reference a plugin reads and follows. */
class Field<T> extends ValueSource<{ readonly value: T | undefined }> {
  readonly get = (): T | undefined => this.getSnapshot().value
}

function fixture(muted?: readonly string[]) {
  const config = { muted: new Field<readonly string[]>({ value: muted }), system: new Field<OutsideMode>({ value: undefined }) }
  const writer = { set: vi.fn(async (_field: string, _value: unknown) => true), unset: vi.fn(async (_field: string) => true) }
  const preferences = new NoticePreferences(config as never, writer)
  const release = preferences.follow()
  return { config, writer, preferences, release, view: () => preferences.view.getSnapshot() }
}

it('starts from the defaults and follows what another window sets', () => {
  const { config, view, release } = fixture()
  expect(view()).toEqual({ muted: [], system: 'action' })
  config.system.set({ value: 'all' })
  config.muted.set({ value: ['chat.replied'] })
  expect(view()).toEqual({ muted: ['chat.replied'], system: 'all' })
  release()
  config.system.set({ value: 'off' })
  expect(view().system).toBe('all')
})

it('changes at once, writes the whole list, and leaves nothing written that is the default', async () => {
  const { config, writer, preferences, view } = fixture(['a'])
  const muting = preferences.change({ field: 'muted', kind: 'b', isMuted: true })
  expect(view().muted).toEqual(['a', 'b'])
  await muting
  expect(writer.set.mock.calls).toEqual([['muted', ['a', 'b']]])
  // The Host took it but the synced configuration is a moment behind: nothing flickers back.
  expect(view().muted).toEqual(['a', 'b'])
  config.muted.set({ value: ['a', 'b'] })
  config.muted.set({ value: ['a'] })
  expect(view().muted).toEqual(['a'])
  await preferences.change({ field: 'muted', kind: 'a', isMuted: false })
  await preferences.change({ field: 'system', mode: 'action' })
  expect(writer.unset.mock.calls).toEqual([['muted'], ['system']])
})

it('goes back when it was not saved, and tries the same change again', async () => {
  const { writer, preferences, view } = fixture()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  writer.set.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('gone'))
  await preferences.change({ field: 'system', mode: 'all' })
  expect(view()).toEqual({ muted: [], system: 'action', failed: { field: 'system', mode: 'all' } })
  await preferences.change({ field: 'muted', kind: 'a', isMuted: true })
  expect(view()).toEqual({ muted: [], system: 'action', failed: { field: 'muted', kind: 'a', isMuted: true } })
  preferences.retry()
  await vi.waitFor(() => { expect(writer.set).toHaveBeenCalledTimes(3) })
  expect(view()).toEqual({ muted: ['a'], system: 'action' })
})

it('forgets a failure once the page is left', async () => {
  const { writer, preferences, view } = fixture()
  writer.set.mockResolvedValueOnce(false)
  await preferences.change({ field: 'system', mode: 'off' })
  preferences.forgetFailure()
  expect(view().failed).toBeUndefined()
  preferences.retry()
  expect(writer.set).toHaveBeenCalledTimes(1)
})
