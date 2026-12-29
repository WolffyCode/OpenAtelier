/** The terminal APIs answered in memory, with the stream rules of the plug-in client. */
import {
  BackendError, PluginFeed, terminalApis, type ErrorCode, type TerminalCreateInput, type TerminalDown, type TerminalInfo, type TerminalUp,
} from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'
import type { TabRecord } from '@openatelier/frontend-canvas'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import type { TerminalViewer } from '../src/client/model/index.ts'

export interface Attached {
  id: string
  sent: TerminalUp[]
  refused: TerminalUp[]
  push(frame: TerminalDown): void
  /** Without a code the terminal has ended. */
  end(code?: ErrorCode): void
  isReleased: boolean
}

export function info(id: string, change: Partial<TerminalInfo> = {}): TerminalInfo {
  return { id, title: 'zsh', cwd: '/home/me', program: null, state: 'running', exitCode: null, attention: false,
    cols: 80, rows: 24, startedAt: '2026-01-01T00:00:00.000Z', ...change }
}

/** Let every promise that is ready settle. */
export async function settle() {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}

export class FakeBackend {
  readonly calls: { id: string; input: unknown }[] = []
  readonly attached: Attached[] = []
  subscriptions = 0
  /** Refuse the next calls of an API with this error. */
  readonly refused = new Map<string, ErrorCode>()
  private changes: PluginFeed<Json> | undefined

  readonly api: Business = {
    invoke: async (id, input) => {
      this.check(id)
      this.calls.push({ id, input })
      return id === terminalApis.create.id ? { ...info((input as TerminalCreateInput).id) } : {}
    },
    subscribe: (id) => {
      this.check(id)
      this.subscriptions++
      this.changes = new PluginFeed<Json>(() => {}, 'feed')
      return this.changes
    },
    connect: (id, input) => {
      this.check(id)
      const feed = new PluginFeed<Json>(() => { attached.isReleased = true }, 'ordered')
      let ended = false
      const attached: Attached = {
        id: (input as { id: string }).id, sent: [], refused: [], isReleased: false,
        push: frame => feed.push(frame),
        end(code) { ended = true; feed.end(code && new BackendError(code)) },
      }
      this.attached.push(attached)
      return {
        opened: Promise.resolve(), release: () => feed.release(), [Symbol.asyncIterator]: () => feed[Symbol.asyncIterator](),
        send(value: Json) {
          if (!ended) return void attached.sent.push(value as TerminalUp)
          attached.refused.push(value as TerminalUp)
          throw Object.assign(new Error('closed stream'), { code: 'oa:error.conflict' })
        },
      }
    },
  }

  private check(id: string) {
    const code = this.refused.get(id)
    if (code) throw new BackendError(code)
  }

  /** Deliver a roster. Null is the answer while no terminal process is connected. */
  async list(items: TerminalInfo[] | null) {
    this.changes!.push(items as Json)
    await settle()
  }

  async loseRoster(code: ErrorCode) {
    this.changes!.end(new BackendError(code))
    await settle()
  }

  callsOf(api: { id: string }) { return this.calls.filter(call => call.id === api.id).map(call => call.input) }
  get last() { return this.attached.at(-1)! }
}

export class FakeWindow {
  readonly closed: string[] = []
  readonly patches: Partial<TabRecord>[] = []
  readonly statuses = new Map<string, [title: string, status: string]>()
  close = (ids: ReadonlySet<string>) => { this.closed.push(...ids) }
  patch = (_: ReadonlySet<string>, patch: Partial<TabRecord>) => { this.patches.push(patch) }
  status = (ids: ReadonlySet<string>, title: string, status: string) => { for (const id of ids) this.statuses.set(id, [title, status]) }
}

export class FakeViewer implements TerminalViewer {
  readonly drawn: string[] = []
  screen = async (cols: number, rows: number, text: string) => { this.drawn.push(`screen ${cols}x${rows} ${text}`); return true }
  output = async (text: string) => { this.drawn.push('output ' + text); return true }
  size = (cols: number, rows: number) => { this.drawn.push(`size ${cols}x${rows}`) }
}

export function tab(id: string, change: Partial<TabRecord> = {}): TabRecord { return { id, kind: 'oa:terminal', ...change } }
