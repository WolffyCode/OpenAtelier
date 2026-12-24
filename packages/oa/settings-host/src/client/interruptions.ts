/** What a restart of the Host would stop, by name: conversations at work and terminals that are open. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import type { TerminalSnapshot } from '@openatelier/component-terminal/client/contract'

/** The names of what would stop. */
export interface Interruptions {
  readonly chats: readonly string[]
  readonly terminals: readonly string[]
}

/** One conversation, as far as its name and what it belongs to go. */
export interface ChatFacts {
  readonly id: string
  readonly parentId?: string
  readonly displayTitle: string
  readonly isRunning: boolean
}

/**
 * The conversations at work, each once: work of a conversation under another one is that one's.
 * @param chats - every conversation this window knows.
 * @returns their names.
 */
export function chatsAtWork(chats: readonly ChatFacts[]): readonly string[] {
  const byId = new Map(chats.map(chat => [chat.id, chat]))
  const topOf = (chat: ChatFacts): ChatFacts => {
    const parent = chat.parentId === undefined ? undefined : byId.get(chat.parentId)
    return parent === undefined ? chat : topOf(parent)
  }
  const tops = new Set(chats.filter(chat => chat.isRunning).map(topOf))
  return [...tops].map(chat => chat.displayTitle)
}

/**
 * A terminal's name: its shell and the folder it was opened in.
 * @param terminal - the terminal.
 * @returns the name.
 */
export function terminalName(terminal: Pick<TerminalSnapshot, 'title' | 'cwd'>): string {
  const { title, cwd } = terminal
  const folder = cwd.split('/').findLast(part => part !== '')
  return folder === undefined ? title : `${title} · ${folder}`
}

/**
 * Whether nothing would stop.
 * @param interruptions - what would.
 * @returns whether that is nothing.
 */
export function isNothing(interruptions: Interruptions): boolean {
  return interruptions.chats.length === 0 && interruptions.terminals.length === 0
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index])
}

/**
 * Follow what a restart would stop.
 * @param ctx - the browser plugin context; terminals count once their plugin is there.
 * @returns the names, following every change.
 */
export function followInterruptions(ctx: Context): HostObservable<Interruptions> {
  const terminals = new ValueSource<readonly TerminalSnapshot[]>([])
  ctx.inject(['terminal'], (scope) => {
    const { running } = scope.terminal
    const update = (): void => { terminals.set(running.getSnapshot()) }
    scope.effect(() => {
      const release = running.subscribe(update)
      update()
      return () => {
        release()
        terminals.set([])
      }
    }, 'settings-host: open terminals')
  })
  const { sessionStatus } = ctx.uiSession
  return derived([ctx.sessions.list, sessionStatus, terminals], () => {
    const statuses = sessionStatus.getSnapshot()
    const chats = Object.values(ctx.sessions.list.getSnapshot().byId).map(({ id, parentId, displayTitle, running }): ChatFacts => ({
      id, displayTitle, isRunning: statuses.get(id)?.running ?? running, ...parentId === undefined ? {} : { parentId },
    }))
    return { chats: chatsAtWork(chats), terminals: terminals.getSnapshot().map(terminalName) }
  }, (left, right) => sameNames(left.chats, right.chats) && sameNames(left.terminals, right.terminals))
}
