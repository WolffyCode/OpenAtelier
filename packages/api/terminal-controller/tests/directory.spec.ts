/** Terminals kept under a directory that belongs to no Session: OpenAtelier's canvas asks for them this way. */
import { homedir } from 'node:os'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessSpawnSpec, SubprocessTerminalEnvironment, SubprocessTerminalHandle } from '@deepseek-ai/dsh-subprocess'
import type { PeerId, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalController, type Config } from '../src/index.ts'
import { directoryPlace, HOME_DIRECTORY } from '../src/place.ts'
import { inputChannel } from './input.ts'
import type { TerminalInput, WebTerminalId } from '../src/types.ts'

const roots: Context[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose())) })

const config: Config = {
  shell: { path: '/bin/bash', name: 'bash', args: ['--noprofile', '--norc', '-i'] }, shellCandidates: ['bash'],
  maxTerminals: 2, maxAgentTerminals: 1, maxCols: 200, maxRows: 100, scrollback: 100, maxBufferedBytes: 100_000,
  maxInputBytes: 1000, disposeGraceMs: 100, unattendedTimeoutMs: 7_200_000, activityPollIntervalMs: 30_000, cleanupRetryMs: 60_000,
}
const PROJECT_DIRECTORY = '/users/me/project'
const OTHER_DIRECTORY = '/users/me/other'
const RELATIVE_DIRECTORY = 'project'
const terminalId = 'directory-terminal' as WebTerminalId
const request = { id: terminalId, cols: 80, rows: 24 }
const limits = { maxCols: 200, maxRows: 100, maxInputBytes: 1000, maxBufferedBytes: 100_000, scrollback: 100 }
const signal = (): AbortSignal => new AbortController().signal

/** Assert a call fails because no terminal is kept where it looks. */
function refuseUnavailable(call: () => unknown): void {
  expect(call).toThrow(expect.objectContaining({ code: 'terminal/unavailable' }))
}

/** Assert a call fails because the directory it names is not absolute. */
function refuseRelativeDirectory(call: () => unknown): void {
  expect(call).toThrow(expect.objectContaining({ code: 'terminal/invalid-directory', details: { directory: RELATIVE_DIRECTORY } }))
}

/** The process of one terminal as the provider hands it out; each spawn makes its own. */
function spawnTerminalProcess() {
  const output = new PassThrough()
  const done = Promise.withResolvers<{ exitCode: number; signal: null }>()
  const handle = {
    pid: 123, output, done: done.promise, write: vi.fn(async () => {}), resize: vi.fn(async () => {}),
    inspectActivity: vi.fn<SubprocessTerminalHandle['inspectActivity']>(async () => ({ state: 'unknown', revision: 0 })),
    inspectForeground: async () => undefined, signalForeground: async () => 123,
    terminate: vi.fn(async () => { output.end(); done.resolve({ exitCode: 0, signal: null }) }),
  }
  return { handle, checked: handle as SubprocessTerminalHandle }
}

function fixture() {
  const ctx = new Context()
  roots.push(ctx)
  const effects = vi.spyOn(ctx.fiber, 'effect')
  const processes: ReturnType<typeof spawnTerminalProcess>[] = []
  const subprocess = {
    terminalEnvironment: vi.fn(async (): Promise<SubprocessTerminalEnvironment> => ({ platform: 'posix', defaultShell: '/bin/bash' })),
    resolveExecutable: vi.fn(async (path: string) => path),
    spawnTerminal: vi.fn(async () => {
      const spawned = spawnTerminalProcess()
      processes.push(spawned)
      return spawned.checked
    }),
    spawn: vi.fn((_spec: SubprocessSpawnSpec) => ({
      done: Promise.resolve<{ exitCode: number | null; signal: NodeJS.Signals | null }>({ exitCode: 0, signal: null }),
    })),
  }
  ctx.provide('subprocess', subprocess as never)
  const controller = new TerminalController(ctx, config)
  const disposeEffect = (label: string): Promise<void> => {
    const index = effects.mock.calls.findIndex(call => call[1] === label)
    const result = effects.mock.results[index]
    if (result?.type !== 'return' || typeof result.value !== 'function') throw new Error(`Missing effect: ${label}`)
    return result.value()
  }
  return { ctx, controller, subprocess, processes, disposeEffect }
}

/** The one process a test spawned. */
function onlyProcess(processes: readonly ReturnType<typeof spawnTerminalProcess>[]) {
  if (processes.length !== 1) throw new Error(`Expected one spawned process, found ${String(processes.length)}`)
  const [process] = processes
  if (process === undefined) throw new Error('The spawned process is missing')
  return process.handle
}

function attachDirectory(
  ctx: Context, directory: string, id: WebTerminalId, signal: AbortSignal, input = inputChannel<TerminalInput>().source,
) {
  const invocation: RemoteInvocation = {
    request: { namespace: 'terminal', method: 'attachInDirectory', args: {} }, service: 'terminalController', signal,
    peer: { id: 'test-peer' as PeerId, ctx, principal: { kind: 'owner' }, interactions: 'answer', signal, dispose: async () => {} },
    uplink: <In>() => input as AsyncIterable<In>,
  }
  return ctx.extend({ invocation }).terminalController.attachInDirectory(directory, id, signal)
}

describe('TerminalController terminals kept under a directory', () => {
  it('reads the limits with the directory itself, resolving ~ to the home directory', () => {
    const { controller } = fixture()
    expect(controller.environmentInDirectory(PROJECT_DIRECTORY, signal())).toEqual({ cwd: PROJECT_DIRECTORY, ...limits })
    expect(controller.environmentInDirectory(HOME_DIRECTORY, signal())).toEqual({ cwd: homedir(), ...limits })
  })

  it('refuses a directory that is not absolute, before touching a process', async () => {
    const { controller, subprocess, processes } = fixture()
    refuseRelativeDirectory(() => { controller.environmentInDirectory(RELATIVE_DIRECTORY, signal()) })
    refuseRelativeDirectory(() => { void controller.shellsInDirectory(RELATIVE_DIRECTORY, signal()) })
    await expect(controller.createInDirectory(RELATIVE_DIRECTORY, request, signal())).rejects.toMatchObject({ code: 'terminal/invalid-directory' })
    expect(subprocess.spawnTerminal).not.toHaveBeenCalled()
    expect(processes).toHaveLength(0)
  })

  it('starts the default shell in the directory with no Session variable, and lists it under the directory alone', async () => {
    const { controller, subprocess } = fixture()
    const info = await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    expect(info).toMatchObject({
      id: terminalId, title: 'bash', cwd: PROJECT_DIRECTORY, cols: 80, rows: 24, state: 'running', origin: 'user', control: 'user',
    })
    expect(subprocess.spawnTerminal).toHaveBeenCalledWith(expect.objectContaining({
      argv: ['/bin/bash', '--noprofile', '--norc', '-i'], cwd: PROJECT_DIRECTORY, env: {},
    }))
    expect(controller.list(directoryPlace(PROJECT_DIRECTORY))).toEqual([info])
    expect(controller.list(directoryPlace(OTHER_DIRECTORY))).toEqual([])
    expect(controller.list('some-session' as SessionId)).toEqual([])
  })

  it('runs the command as the first input, once, and keeps the terminal when asked for it again', async () => {
    const { controller, subprocess, processes } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, { ...request, command: 'echo ready' }, signal())
    expect(onlyProcess(processes).write).toHaveBeenCalledTimes(1)
    expect(onlyProcess(processes).write).toHaveBeenCalledWith('echo ready\r')
    await controller.createInDirectory(PROJECT_DIRECTORY, { ...request, command: 'echo again' }, signal())
    expect(onlyProcess(processes).write).toHaveBeenCalledTimes(1)
    expect(subprocess.spawnTerminal).toHaveBeenCalledTimes(1)
  })

  it('takes a selected shell only from the discovered ones', async () => {
    const { controller, subprocess } = fixture()
    await expect(controller.createInDirectory(PROJECT_DIRECTORY, { ...request, shellPath: '/usr/bin/fish' }, signal()))
      .rejects.toThrow('Selected shell is not available')
    expect(subprocess.spawnTerminal).not.toHaveBeenCalled()
    const info = await controller.createInDirectory(PROJECT_DIRECTORY, { ...request, shellPath: '/bin/bash' }, signal())
    expect(info.shell.path).toBe('/bin/bash')
  })

  it('attaches a screen snapshot, routes input to the process and acknowledges it', async () => {
    const { ctx, controller, processes } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    const input = inputChannel<TerminalInput>()
    const stream = attachDirectory(ctx, PROJECT_DIRECTORY, terminalId, signal(), input.source)[Symbol.asyncIterator]()
    try {
      expect(await stream.next()).toMatchObject({ done: false, value: { type: 'snapshot', info: { id: terminalId, state: 'running' } } })
      input.push({ type: 'write', sequence: 1, data: 'ls\r' })
      expect(await stream.next()).toMatchObject({ done: false, value: { type: 'ack', sequence: 1 } })
    } finally { await stream.return?.() }
    expect(onlyProcess(processes).write).toHaveBeenCalledWith('ls\r')
  })

  it('holds and renames through the directory, and finds nothing of it from another directory', async () => {
    const { ctx, controller } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    const held = controller.retain(directoryPlace(PROJECT_DIRECTORY), terminalId, signal())[Symbol.asyncIterator]()
    try {
      expect(await held.next()).toMatchObject({ done: false, value: { type: 'retained' } })
    } finally { await held.return?.() }
    controller.renameInDirectory(PROJECT_DIRECTORY, terminalId, 'build')
    expect(controller.list(directoryPlace(PROJECT_DIRECTORY))).toMatchObject([{ title: 'build' }])
    refuseUnavailable(() => { controller.retain(directoryPlace(OTHER_DIRECTORY), terminalId, signal()) })
    refuseUnavailable(() => { controller.renameInDirectory(OTHER_DIRECTORY, terminalId, 'elsewhere') })
    refuseUnavailable(() => { attachDirectory(ctx, OTHER_DIRECTORY, terminalId, signal()) })
  })

  it('keeps the Session apart: a Session path never reaches a directory’s terminal, nor the other way round', async () => {
    const { ctx, controller } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    const session = { id: 'session' as SessionId, ctx, session: { id: 'session' as SessionId, header: {} } } as unknown as Agent
    refuseUnavailable(() => { controller.rename(session, terminalId, 'elsewhere') })
    refuseUnavailable(() => { void controller.handBack(session, terminalId, false) })
    await controller.close(session, terminalId)
    expect(controller.list(session.id)).toEqual([])
    expect(controller.list(directoryPlace(PROJECT_DIRECTORY))).toHaveLength(1)
  })

  it('counts the limit per directory', async () => {
    const { controller, subprocess } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    await controller.createInDirectory(PROJECT_DIRECTORY, { ...request, id: 'second' as WebTerminalId }, signal())
    await expect(controller.createInDirectory(PROJECT_DIRECTORY, { ...request, id: 'third' as WebTerminalId }, signal()))
      .rejects.toMatchObject({ code: 'terminal/limit-reached', details: { limit: 2 } })
    const elsewhere = await controller.createInDirectory(OTHER_DIRECTORY, { ...request, id: 'third' as WebTerminalId }, signal())
    expect(elsewhere.cwd).toBe(OTHER_DIRECTORY)
    expect(subprocess.spawnTerminal).toHaveBeenCalledTimes(3)
  })

  it('keeps ~ and the home directory’s absolute path as two owners', async () => {
    const { controller, subprocess } = fixture()
    await controller.createInDirectory(HOME_DIRECTORY, request, signal())
    const byPath = await controller.createInDirectory(homedir(), request, signal())
    expect(subprocess.spawnTerminal).toHaveBeenCalledTimes(2)
    expect(byPath.cwd).toBe(homedir())
    expect(controller.list(directoryPlace(HOME_DIRECTORY))).toHaveLength(1)
    expect(controller.list(directoryPlace(homedir()))).toHaveLength(1)
  })

  it('ends the process on close, forgets the terminal and refuses the identity afterwards', async () => {
    const { controller, processes } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    await controller.closeInDirectory(PROJECT_DIRECTORY, terminalId)
    expect(onlyProcess(processes).terminate).toHaveBeenCalledTimes(1)
    expect(controller.list(directoryPlace(PROJECT_DIRECTORY))).toEqual([])
    await expect(controller.closeInDirectory(PROJECT_DIRECTORY, terminalId)).resolves.toBeUndefined()
    await expect(controller.createInDirectory(PROJECT_DIRECTORY, request, signal())).rejects.toMatchObject({ code: 'terminal/unavailable' })
  })

  it('discovers the Host’s shells for a directory', async () => {
    const { controller } = fixture()
    expect(await controller.shellsInDirectory(HOME_DIRECTORY, signal())).toEqual([expect.objectContaining({ path: '/bin/bash', name: 'bash' })])
  })

  it('ends every directory’s terminals when the controller is disposed', async () => {
    const { controller, processes, disposeEffect } = fixture()
    await controller.createInDirectory(PROJECT_DIRECTORY, request, signal())
    await controller.createInDirectory(HOME_DIRECTORY, { ...request, id: 'at-home' as WebTerminalId }, signal())
    await disposeEffect('terminal-controller.processes')
    expect(processes.map(spawned => spawned.handle.terminate.mock.calls.length)).toEqual([1, 1])
    expect(controller.list(directoryPlace(PROJECT_DIRECTORY))).toEqual([])
    expect(controller.list(directoryPlace(HOME_DIRECTORY))).toEqual([])
  })
})
