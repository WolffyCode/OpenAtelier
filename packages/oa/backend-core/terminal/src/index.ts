/** The terminals of one application, as the gateway offers them. */
import { fileURLToPath } from 'node:url'
import type { guardClient } from '@openatelier/backend-core-guard'
import {
  BackendError, solarizedDark, terminalDefaults,
  type Open, type Source, type TerminalCreateInput, type TerminalDown, type TerminalInfo,
} from '@openatelier/contracts-backend'
import { parseInput, validSize } from './input.ts'
import { accountShell, installedFonts, installedShells } from './installed.ts'
import { TerminalLink } from './link/index.ts'

interface Options {
  /** Verified private data root. */
  root: string
  version: string
  guard: ReturnType<typeof guardClient>
  layout: ConstructorParameters<typeof TerminalLink>[0]['layout']
  /** Of a login shell. May take a while, and only new terminals wait for it. */
  environment(): Promise<Readonly<Record<string, string>>>
  report(error: unknown): void
}

const crashNotice = '终端进程意外退出，原来的程序没了'

function hostProgram(version: string) {
  const entry = new URL(`./host/worker.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  return { program: fileURLToPath(entry), args: [version], env: {}, input: null }
}

/** @returns At once. The terminal process starts, or is found again, in the background. */
export function openTerminal({ root, version, guard, layout, environment, report }: Options) {
  const link = new TerminalLink({ root, version, guard, layout, report, program: hostProgram(version), palette: solarizedDark })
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
    const env = { ...await environment() }
    try {
      return await link.create({
        id, title, cols, rows, env, cwd: cwd || env.HOME!, shell: shell || accountShell(),
        history: terminalDefaults.history, notice: link.isLost(id) ? crashNotice : null,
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

  async function fonts() {
    try { return await installedFonts() } catch (error) {
      report(error)
      throw new BackendError('oa:error.unavailable')
    }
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
    changes, create, attach, rename, fonts,
    shells: async () => installedShells(await environment()),
    /** Terminals that a quit would stop. */
    interrupted: () => link.interrupted(),
    /** Leaves every shell running. Only the guard stops them. */
    close: () => link.dispose(),
  }
}
