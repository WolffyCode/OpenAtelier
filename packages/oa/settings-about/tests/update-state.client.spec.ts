/** What the page says for each state of the updater and of the host. */
import { expect, it } from 'vitest'
import type { DesktopUpdateFailureKind, DesktopUpdateDetails } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import { channelOf } from '../src/client/channel.ts'
import { chatsAtWork, terminalName } from '../src/client/interruptions.ts'
import { browserState, desktopState } from '../src/client/update-state.ts'

const feed = (state: Partial<DesktopUpdateDetails>): DesktopUpdateDetails => ({ phase: 'idle', source: 'feed', ...state })
const failed = (failure: DesktopUpdateFailureKind, version?: string): DesktopUpdateDetails =>
  feed({ phase: 'error', failure, ...version === undefined ? {} : { version } })

it('calls this version the latest only after the feed answered', () => {
  expect(desktopState(undefined, false)).toEqual({ kind: 'checking' })
  expect(desktopState(feed({}), false)).toEqual({ kind: 'checking' })
  expect(desktopState(feed({}), true)).toEqual({ kind: 'current' })
  expect(desktopState(feed({ source: 'none' }), false)).toEqual({ kind: 'own-build' })
  expect(desktopState(feed({ source: 'misplaced', phase: 'available', version: '0.1.0' }), true)).toEqual({ kind: 'misplaced' })
})

it('offers a version with its size and what changed, a line each', () => {
  const notes = '## Changes\n- One\n\n * Two\nThree - four\n'
  expect(desktopState(feed({ phase: 'available', version: '0.1.0', notes, bytes: 5 }), true))
    .toEqual({ kind: 'available', offer: { version: '0.1.0', notes: ['Changes', 'One', 'Two', 'Three - four'], bytes: 5 } })
  const offer = { version: '0.1.0', notes: [] }
  expect(desktopState(feed({ phase: 'downloading', version: '0.1.0', percent: 45 }), true)).toEqual({ kind: 'downloading', offer, percent: 45 })
  expect(desktopState(feed({ phase: 'installing', version: '0.1.0' }), true)).toEqual({ kind: 'restarting', offer })
})

it('says what failed and why', () => {
  const offer = { version: '0.1.0', notes: [] }
  expect(desktopState(failed('check-network'), true)).toEqual({ kind: 'check-failed', why: 'network' })
  expect(desktopState(failed('check'), true)).toEqual({ kind: 'check-failed', why: 'other' })
  expect(desktopState(feed({ configurationError: 'read' }), true)).toEqual({ kind: 'check-failed', why: 'settings' })
  expect(desktopState(failed('download-space', '0.1.0'), true)).toEqual({ kind: 'download-failed', offer, why: 'space' })
  expect(desktopState(failed('stop-failed', '0.1.0'), true)).toEqual({ kind: 'install-failed', offer, why: 'busy' })
  expect(desktopState(failed('tasks-changed', '0.1.0'), true)).toEqual({ kind: 'ready', offer })
})

it('names the two builds of a browser by their commits', () => {
  expect(browserState(undefined)).toEqual({ kind: 'web' })
  const page = { version: '0.3.0', commit: '1111111111aaaa' }
  expect(browserState({ page, previous: page, host: { version: '0.3.0', commit: '2222222222bbbb' } }))
    .toEqual({ kind: 'page-old', page: '1111111111', host: '2222222222' })
  expect(browserState({ page, previous: page, host: undefined })).toEqual({ kind: 'page-old', page: '1111111111', host: '?' })
})

it('counts work under a conversation as that conversation, once', () => {
  expect(chatsAtWork([
    { id: 'a', displayTitle: 'Login', isRunning: true },
    { id: 'a1', parentId: 'a', displayTitle: 'Reader', isRunning: true },
    { id: 'b', displayTitle: 'Icons', isRunning: false },
    { id: 'b1', parentId: 'b', displayTitle: 'Drawer', isRunning: true },
    { id: 'c', displayTitle: 'Idle', isRunning: false },
    { id: 'd1', parentId: 'gone', displayTitle: 'Orphan', isRunning: true },
  ])).toEqual(['Login', 'Icons', 'Orphan'])
  expect(terminalName({ title: 'zsh', cwd: '/Users/me/project' })).toBe('zsh · project')
  expect(terminalName({ title: 'zsh', cwd: '/' })).toBe('zsh')
})

it('reads the application off its name', () => {
  expect(channelOf('OpenAtelier Alpha', 'OpenAtelier')).toBe('alpha')
  expect(channelOf('OpenAtelier', 'OpenAtelier')).toBe('release')
  expect(channelOf('OpenAtelier 2.0', 'OpenAtelier')).toBeUndefined()
  expect(channelOf(undefined, 'OpenAtelier')).toBeUndefined()
})
