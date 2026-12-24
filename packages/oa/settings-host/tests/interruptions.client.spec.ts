/** What a restart stops, by name. */
import { expect, it } from 'vitest'
import { chatsAtWork, terminalName } from '../src/client/interruptions.ts'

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
