/** The terminal registry: snapshots read off the Host's model, and starting, finding, ending and holding terminals. */
import { describe, expect, it, vi } from 'vitest'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'
import { TerminalSessions } from '../src/client/sessions.ts'
import { FakeTerminalModels, infoOf, runningState, type FakeView } from './support/fakes.client.ts'

const home = directoryPlace(HOME_DIRECTORY)
const project = directoryPlace('/users/me/project')
const foundId = 'found-terminal' as WebTerminalId
const startedId = 'started-terminal' as WebTerminalId

/** The model's view of a terminal, which a test has made exist. */
function viewOf(models: FakeTerminalModels, id: WebTerminalId): FakeView {
  const view = models.viewOf(id)
  if (view === undefined) throw new Error(`The model has no view of ${id}`)
  return view
}

/** A terminal with one more output frame than it had. */
function withOutput(view: FakeView, data: string): void {
  const before = view.state.getSnapshot().render?.revision ?? 0
  view.state.set({ ...view.state.getSnapshot(), render: { revision: before + 1, frame: { type: 'output', sequence: before + 1, data } } })
}

describe('TerminalSessions', () => {
  it('starts a terminal under a new identity, and reports it starting until the Host has it running', () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const session = sessions.start(home, { command: 'echo ready' })
    expect(models.started).toEqual([{ place: home, id: session.id, launch: { command: 'echo ready' } }])
    expect(sessions.snapshotOf(session.id)).toEqual({ id: session.id, title: '', cwd: '', status: 'starting', isRunning: false, exitCode: null })
    const changes = vi.fn()
    const release = sessions.subscribe(session.id, changes)
    viewOf(models, session.id).state.set(runningState(session.id, '/users/me'))
    expect(changes).toHaveBeenCalledOnce()
    expect(sessions.snapshotOf(session.id)).toEqual({ id: session.id, title: 'zsh', cwd: '/users/me', status: 'running', isRunning: true, exitCode: null })
    release()
  })

  it('lists the terminals whose shell is alive', () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    expect(sessions.running.getSnapshot()).toBe(sessions.running.getSnapshot())
    const session = sessions.start(project, {})
    const changes = vi.fn()
    const release = sessions.running.subscribe(changes)
    viewOf(models, session.id).state.set(runningState(session.id, '/users/me/project'))
    expect(sessions.running.getSnapshot().map(({ id, title }) => ({ id, title }))).toEqual([{ id: session.id, title: 'zsh' }])
    expect(changes).toHaveBeenCalledOnce()
    release()
  })

  it('writes paths as words of a command, only in a running terminal and only what a prompt holds', async () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const session = sessions.start(project, {})
    expect(await sessions.insertPaths(session.id, ['/a'])).toBe('not-at-prompt')
    viewOf(models, session.id).state.set(runningState(session.id, '/users/me/project'))
    expect(await sessions.insertPaths(session.id, ['/a/b-1.ts', '/工作 目录/it\'s $(x)'])).toBe('inserted')
    expect(models.insertAtPrompt).toHaveBeenCalledExactlyOnceWith('/users/me/project', session.id, "/a/b-1.ts '/工作 目录/it'\\''s $(x)' ")
    expect(await sessions.insertPaths(session.id, ['/a', '/b\nrm'])).toBe('unwritable-path')
    models.insertAtPrompt.mockResolvedValueOnce('not-at-prompt')
    expect(await sessions.insertPaths(session.id, ['/a'])).toBe('not-at-prompt')
    expect(await sessions.insertPaths(foundId, ['/a'])).toBe('not-at-prompt')
    expect(models.insertAtPrompt).toHaveBeenCalledTimes(2)
  })

  it('keeps the snapshot as it is while only output arrives', () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const session = sessions.start(project, {})
    const view = viewOf(models, session.id)
    view.state.set(runningState(session.id, '/users/me/project'))
    const changes = vi.fn()
    const release = sessions.subscribe(session.id, changes)
    withOutput(view, 'hello')
    withOutput(view, ' world')
    expect(changes).not.toHaveBeenCalled()
    release()
  })

  it.each([
    { name: 'exited by itself', state: { ...runningState(startedId), info: { ...infoOf(startedId), state: 'exited' as const, exitCode: 0 } }, status: 'exited', isRunning: false },
    { name: 'closed on request', state: { ...runningState(startedId), phase: 'closed' as const, writable: false }, status: 'closed', isRunning: false },
    { name: 'failed to start', state: { phase: 'failed' as const, writable: false, error: 'shell not found' }, status: 'failed', isRunning: false },
    { name: 'gone from the Host', state: { phase: 'failed' as const, writable: false, issue: 'missingTerminal' as const }, status: 'unavailable', isRunning: false },
    { name: 'out of reach, still running', state: { ...runningState(startedId), phase: 'disconnected' as const, writable: false }, status: 'running', isRunning: true },
    { name: 'still starting', state: { phase: 'creating' as const, writable: false }, status: 'starting', isRunning: false },
  ])('tells a terminal that is $name apart', ({ state, status, isRunning }) => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const session = sessions.start(home, {})
    viewOf(models, session.id).state.set(state)
    expect(sessions.snapshotOf(session.id)).toMatchObject({ status, isRunning })
  })

  it('reports why a terminal that failed cannot be used, and nothing else', () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const failed = sessions.start(home, {})
    viewOf(models, failed.id).state.set({ phase: 'failed', writable: false, error: 'shell not found' })
    expect(sessions.snapshotOf(failed.id)?.error).toBe('shell not found')
    const running = sessions.start(project, {})
    viewOf(models, running.id).state.set(runningState(running.id))
    expect(sessions.snapshotOf(running.id)).not.toHaveProperty('error')
  })

  it('finds a terminal it did not start without starting one, and knows it from then on', () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const found = sessions.adopt(home, foundId)
    expect(models.found).toEqual([{ place: home, id: foundId }])
    expect(models.started).toEqual([])
    expect(sessions.adopt(home, foundId)).toBe(found)
    expect(models.found).toHaveLength(1)
  })

  it('ends a terminal, forgets it, and says when the Host could not end the process', async () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const stuck = sessions.start(home, {})
    const ended = sessions.start(project, {})
    models.closeOutcome = 'failed'
    await expect(sessions.end(stuck)).resolves.toBe('failed')
    expect(sessions.snapshotOf(stuck.id)).toBeUndefined()
    models.closeOutcome = 'ended'
    await expect(sessions.end(ended)).resolves.toBe('ended')
    expect(models.ended).toEqual([{ place: home, id: stuck.id }, { place: project, id: ended.id }])
    expect(sessions.all()).toEqual([])
  })

  it('asks the Host to hold every terminal it knows and no other', async () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const first = sessions.start(home, {})
    const second = sessions.start(project, {})
    const found = sessions.adopt(home, foundId)
    sessions.hold()
    expect(models.held().toSorted()).toEqual([first.id, second.id, found.id].toSorted())
    await sessions.end(second)
    sessions.hold()
    expect(models.held().toSorted()).toEqual([first.id, found.id].toSorted())
    sessions.release()
    expect(models.held()).toEqual([])
  })

  it.each([
    { name: 'by name', asked: 'bash', path: '/bin/bash' },
    { name: 'by path', asked: '/bin/zsh', path: '/bin/zsh' },
    { name: 'by name in any letter case', asked: 'ZSH', path: '/bin/zsh' },
  ])('finds an installed shell $name', async ({ asked, path }) => {
    const sessions = new TerminalSessions(new FakeTerminalModels())
    await expect(sessions.shellPathOf(home, asked, new AbortController().signal)).resolves.toBe(path)
  })

  it('finds no shell in a name nothing installed answers to', async () => {
    const sessions = new TerminalSessions(new FakeTerminalModels())
    await expect(sessions.shellPathOf(home, 'fish', new AbortController().signal)).resolves.toBeUndefined()
  })

  it('follows a terminal it does not know yet, until it does', () => {
    const models = new FakeTerminalModels()
    const sessions = new TerminalSessions(models)
    const changes = vi.fn()
    const release = sessions.subscribe(foundId, changes)
    const session = sessions.adopt(home, foundId)
    expect(changes).toHaveBeenCalledOnce()
    viewOf(models, session.id).state.set(runningState(foundId))
    expect(changes).toHaveBeenCalledTimes(2)
    release()
  })
})
