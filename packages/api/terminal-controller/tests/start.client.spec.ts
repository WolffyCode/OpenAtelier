/** Terminals kept under a directory that belongs to no Session, started under a chosen identity through the client model. */
import { setImmediate } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { streamMethod } from '@deepseek-ai/dsh-remote-mock'
import { RemoteStream, type ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-terminal-controller/remote'
import type { TerminalEnvironment, WebTerminalId, WebTerminalInfo } from '../src/types.ts'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import type { TerminalNamespace } from '../src/client/model.ts'
import * as TerminalClient from '../src/client/index.ts'
import type { TerminalCloseOutcome } from '../src/client/index.ts'

const home = directoryPlace(HOME_DIRECTORY)
const terminalId = 'chosen-identity' as WebTerminalId
const shell = { name: 'zsh', path: '/bin/zsh', args: ['-i'] }
const info: WebTerminalInfo = {
  id: terminalId, shell, title: 'zsh', cwd: '/users/me', rows: 24, cols: 80, state: 'running', exitCode: null, origin: 'user', control: 'user',
}
const environment: TerminalEnvironment = {
  cwd: info.cwd, maxInputBytes: 1000, maxBufferedBytes: 100_000, maxCols: 200, maxRows: 100, scrollback: 100,
}
const signal = (): AbortSignal => new AbortController().signal
const success = <T>(value: T): RemoteResult<T> => ({ ok: true, value })
const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function storage() {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() { return data.size },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  })
}

function fixture() {
  const refused = async (): Promise<never> => { throw new Error('a directory place must not resolve a Session') }
  const remote = {
    environment: vi.fn(refused), shells: vi.fn(refused), create: vi.fn(refused),
    attach: vi.fn<TerminalNamespace['attach']>(() => { throw new Error('a directory place must not resolve a Session') }),
    rename: vi.fn(refused), close: vi.fn(refused), handBack: vi.fn(refused),
    environmentInDirectory: vi.fn<TerminalNamespace['environmentInDirectory']>(async () => success(environment)),
    shellsInDirectory: vi.fn<TerminalNamespace['shellsInDirectory']>(async () => success([shell])),
    createInDirectory: vi.fn<TerminalNamespace['createInDirectory']>(async (_directory, request) => success({ ...info, id: request.id })),
    attachInDirectory: vi.fn<TerminalNamespace['attachInDirectory']>(streamMethod<TerminalNamespace['attachInDirectory']>(async function* (_directory, id, theSignal) {
      yield { type: 'snapshot' as const, writable: true, sequence: 0, screen: 'kept', info: { ...info, id } }
      await new Promise<void>((resolve) => {
        if (theSignal?.aborted) resolve()
        else theSignal?.addEventListener('abort', () => { resolve() }, { once: true })
      })
    })),
    renameInDirectory: vi.fn<TerminalNamespace['renameInDirectory']>(async () => success(undefined)),
    insertInDirectory: vi.fn<TerminalNamespace['insertInDirectory']>(async () => success('inserted')),
    closeInDirectory: vi.fn<TerminalNamespace['closeInDirectory']>(async () => success(undefined)),
    list: vi.fn(async () => success([info])),
    watch: vi.fn<TerminalNamespace['watch']>(streamMethod<TerminalNamespace['watch']>(async function* (_session, theSignal) {
      yield [info]
      await new Promise<void>((resolve) => {
        if (theSignal?.aborted) resolve()
        else theSignal?.addEventListener('abort', () => { resolve() }, { once: true })
      })
    })),
    retain: vi.fn<TerminalNamespace['retain']>(streamMethod<TerminalNamespace['retain']>(async function* (_session, _id, theSignal) {
      yield { type: 'retained' as const }
      await new Promise<void>((resolve) => {
        if (theSignal?.aborted) resolve()
        else theSignal?.addEventListener('abort', () => { resolve() }, { once: true })
      })
    })),
  } satisfies TerminalNamespace
  const gateway: Pick<ClientRemote, '$stream'> = { $stream: options => new RemoteStream({ generation: createSnapshotStore(undefined) }, options) }
  async function service() {
    const ctx = new Context()
    ctx.provide('remote', { ...gateway, terminal: remote } as never)
    ctx.provide('remote.terminal', remote)
    ctx.provide('connection', { generation: createSnapshotStore({}) } as never)
    const fiber = ctx.plugin(TerminalClient)
    cleanups.push(async () => { await ctx.fiber.dispose() })
    await fiber
    return ctx.webTerminals
  }
  return { remote, service }
}

const sessionForms = ['environment', 'shells', 'create', 'attach', 'rename', 'close', 'handBack'] as const

it('starts the chosen identity in the directory at once, with its command, and never resolves a Session', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const model = service.start(home, terminalId, { command: 'echo ready' })
  await model.refresh()
  expect(model.id).toBe(terminalId)
  expect(model.state.getSnapshot()).toMatchObject({ info: { id: terminalId, state: 'running' }, title: 'zsh' })
  expect(h.remote.environmentInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY, expect.any(AbortSignal))
  expect(h.remote.shellsInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY, expect.any(AbortSignal))
  expect(h.remote.createInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY,
    // The shell the discovery listed first is named with the request, as for any new terminal.
    { id: terminalId, cols: 80, rows: 24, shellPath: shell.path, command: 'echo ready' }, expect.any(AbortSignal))
  expect(h.remote.retain).toHaveBeenCalledWith(home, terminalId, expect.any(AbortSignal))
  expect(h.remote.list).not.toHaveBeenCalled()
  for (const form of sessionForms) expect(h.remote[form]).not.toHaveBeenCalled()
})

it('hands a line for the prompt to the Host with the creation, and tells which lines the Host takes', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  await service.start(home, terminalId, { prefill: 'echo ready' }).refresh()
  expect(h.remote.createInDirectory.mock.lastCall?.[1]).toEqual({ id: terminalId, cols: 80, rows: 24, shellPath: shell.path, prefill: 'echo ready' })
  expect(service.canPrefill('echo "已完成" && ls')).toBe(true)
  for (const refused of ['a\nb', 'a\rb', 'a\tb', 'a\u001bb', 'a\u200bb', 'a\u202eb', 'a\u2028b']) expect(service.canPrefill(refused)).toBe(false)
})

it('answers the same identity with the model it already has, whether started or asked for as a view', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const started = service.start(home, terminalId)
  await started.refresh()
  expect(service.start(home, terminalId)).toBe(started)
  expect(service.view(home, terminalId, terminalId, terminalId)).toBe(started)
  expect(h.remote.createInDirectory).toHaveBeenCalledTimes(1)
})

it('attaches the output of a mounted view through the directory form', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const model = service.start(home, terminalId)
  await model.refresh()
  const unmount = model.mount()
  await vi.waitFor(() => { expect(model.state.getSnapshot().phase).toBe('connected') })
  expect(h.remote.attachInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY, terminalId, expect.any(AbortSignal))
  expect(h.remote.attach).not.toHaveBeenCalled()
  unmount()
  await vi.waitFor(() => { expect(h.remote.attachInDirectory).toHaveBeenCalledTimes(1) })
  // Unmounted, the view keeps its terminal; mounted again, it attaches once more with a fresh screen.
  model.mount()
  await vi.waitFor(() => { expect(h.remote.attachInDirectory).toHaveBeenCalledTimes(2) })
  expect(model.state.getSnapshot().info?.id).toBe(terminalId)
})

it('discovers shells and renames through the directory form', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const model = service.start(home, terminalId)
  await model.refresh()
  expect(await service.launchShells(home, signal())).toEqual({ shells: [shell], selectedShell: '/bin/zsh' })
  await model.rename('build')
  expect(h.remote.renameInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY, terminalId, 'build')
  expect(h.remote.shells).not.toHaveBeenCalled()
  expect(h.remote.rename).not.toHaveBeenCalled()
})

it('waits for the Host to end the terminal before a close returns, and keeps the identity closed', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const model = service.start(home, terminalId)
  await model.refresh()
  const answer = Promise.withResolvers<RemoteResult<void>>()
  h.remote.closeInDirectory.mockImplementationOnce(() => answer.promise)
  let outcome: TerminalCloseOutcome | undefined
  const closed = service.close(home, terminalId, terminalId, terminalId).then((value) => { outcome = value })
  await setImmediate()
  expect(outcome).toBeUndefined()
  expect(h.remote.closeInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY, terminalId)
  answer.resolve(success(undefined))
  await closed
  expect(outcome).toBe('ended')
  expect(model.state.getSnapshot().phase).toBe('closed')
  await expect(service.close(home, terminalId, terminalId, terminalId)).resolves.toBe('ended')
  expect(h.remote.close).not.toHaveBeenCalled()
})

it('reports a close the Host could not carry out as failed, without rejecting, and keeps the request for a retry', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const model = service.start(home, terminalId)
  await model.refresh()
  h.remote.closeInDirectory.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'provider cleanup failed', {}) })
  await expect(service.close(home, terminalId, terminalId, terminalId)).resolves.toBe('failed')
  await vi.waitFor(() => { expect(service.closeFailures.getSnapshot()).toMatchObject([{ id: terminalId, title: 'zsh', message: 'provider cleanup failed' }]) })
  expect(model.state.getSnapshot().phase).not.toBe('closed')
})

it('ends a terminal its window never showed, without a model, through the directory form', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  await expect(service.close(home, 'tab', 'never-shown', 'never-shown' as WebTerminalId)).resolves.toBe('ended')
  expect(h.remote.closeInDirectory).toHaveBeenCalledWith(HOME_DIRECTORY, 'never-shown')
  expect(h.remote.close).not.toHaveBeenCalled()
})

it('treats a terminal whose directory the Host no longer knows as ended', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  h.remote.closeInDirectory.mockResolvedValueOnce({ ok: false, error: new RemoteError('session/not-found', 'no such place', { sessionId: home }) })
  await expect(service.close(home, 'tab', 'gone', 'gone' as WebTerminalId)).resolves.toBe('ended')
})

it('does not let a drop overtake Return while the input stream has not acknowledged it', async () => {
  storage()
  const h = fixture()
  const service = await h.service()
  const model = service.start(home, terminalId)
  await model.refresh()
  const unmount = model.mount()
  await vi.waitFor(() => { expect(model.state.getSnapshot().writable).toBe(true) })
  expect(await service.insertAtPrompt(HOME_DIRECTORY, terminalId, 'first')).toBe('inserted')
  model.write('\r', true)
  expect(await service.insertAtPrompt(HOME_DIRECTORY, terminalId, 'second')).toBe('not-at-prompt')
  expect(h.remote.insertInDirectory).toHaveBeenCalledOnce()
  unmount()
})
