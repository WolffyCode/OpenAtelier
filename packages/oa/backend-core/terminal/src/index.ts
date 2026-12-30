/** The terminals of one application, as the gateway offers them. */
import { userInfo } from 'node:os'
import type { guardClient } from '@openatelier/backend-core-guard'
import {
  BackendError, solarizedDark, terminalHistory,
  type Open, type Source, type TerminalCreateInput, type TerminalDown, type TerminalInfo,
} from '@openatelier/contracts-backend'
import { parseInput, validSize } from './input.ts'
import { TerminalLink } from './link/index.ts'
import { pruneRuntimes, terminalRuntime } from './runtime.ts'

interface Options {
  /** Verified private data root. */
  root: string
  packaged: boolean
  guard: ReturnType<typeof guardClient>
  layout: ConstructorParameters<typeof TerminalLink>[0]['layout']
  /** Of a login shell. May take a while, and only new terminals wait for it. */
  environment(): Promise<Readonly<Record<string, string>>>
  report(error: unknown): void
  opened(cwd: string): void
}

const crashNotice = '终端进程意外退出，原来的程序没了'

/** @returns At once. The terminal process starts, or is found again, in the background. */
export function openTerminal({ root, packaged, guard, layout, environment, report, opened }: Options) {
  const link = new TerminalLink({
    root, guard, layout, report, opened, palette: solarizedDark,
    prepare() {
      const { version, program } = terminalRuntime(root, packaged)
      if (packaged) void pruneRuntimes(root, version).catch(report)
      return { version, program: { program, args: [version], env: {}, input: null } }
    },
  })
  link.retry()

  function unreachable(id: string) {
    return new BackendError(link.connected && !link.has(id) ? 'oa:error.not-found' : 'oa:error.unavailable')
  }

  const changes: Source<TerminalInfo[] | null> = {
    getSnapshot: () => link.connected ? link.getSnapshot() : null,
    subscribe: changed => link.subscribe(changed),
  }

  async function create({ id, cwd, shell, title, cols, rows }: TerminalCreateInput) {
    if (!id || !validSize(cols, rows)) throw new BackendError('oa:error.invalid')
    if (!link.connected && !link.has(id)) throw new BackendError('oa:error.unavailable')
    const env = { ...await environment() }
    try {
      return await link.create({
        id, title, cols, rows, env, cwd: cwd || env.HOME!, shell: shell || userInfo().shell || '/bin/zsh',
        history: terminalHistory, notice: link.isLost(id) ? crashNotice : null,
      })
    } catch (error) {
      report(error)
      throw new BackendError('oa:error.unavailable')
    }
  }

  async function rename({ id, title }: { id: string; title: string }) {
    try { await link.rename(id, title) } catch { throw unreachable(id) }
    return {}
  }

  const attach: Open<{ id: string }, unknown, TerminalDown> = ({ id }, out) => {
    const opening = link.attach(id, frame => out.send(frame))
    void opening.then(async (view) => {
      const error = await view.done
      out.end(error && new BackendError('oa:error.unavailable'))
    }, () => out.end(unreachable(id)))
    return {
      // Input that arrives before the attachment waits for it, in order.
      receive(value) {
        const message = parseInput(value)
        // A lost attachment already ends the stream above.
        void opening.then(view => view.input(message)).catch(() => {})
      },
      closed() { void opening.then(view => view.close(), () => {}) },
    }
  }

  return {
    changes, create, attach, rename,
    /** Terminals that a quit would stop. */
    interrupted: () => link.interrupted(),
    /** Leaves every shell running. Only the guard stops them. */
    close: () => link.dispose(),
  }
}
