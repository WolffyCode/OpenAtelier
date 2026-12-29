import { basename } from 'node:path'
import type { TerminalInfo } from '@openatelier/contracts-backend'
import type { Shadow } from './screen.ts'
import type { openShell } from './shell.ts'
import { observe } from './hooks.ts'

type Shell = ReturnType<typeof openShell>
type Snapshot = Pick<TerminalInfo, 'title' | 'cwd' | 'program' | 'attention'>

export class Prompt {
  private readonly shell: Shell
  private readonly listeners = new Set<() => void>()
  private readonly disposeHooks: (() => void)[] = []
  private custom: string
  private applicationTitle = ''
  private reported = false
  private snapshot: Snapshot

  constructor(shell: Shell, shadow: Shadow, title: string) {
    this.shell = shell
    this.custom = title
    this.snapshot = { cwd: shell.cwd, program: null, title: title || shell.name, attention: false }
    if (shell.events) {
      this.disposeHooks.push(observe(shell.events, (change) => {
        this.reported = true
        this.publish(change)
      }))
    }
    const terminal = shadow.emulator
    const attention = () => {
      if (!shadow.focused) this.publish({ attention: true })
    }
    this.disposeHooks.push(shadow.onEnter(() => this.publish({ attention: false })))
    const hooks = [
      terminal.onTitleChange((text) => { this.applicationTitle = text; this.publish({}) }),
      terminal.onBell(attention),
      terminal.parser.registerOscHandler(9, (text) => {
        if (text !== '4' && !text.startsWith('4;')) attention()
        return true
      }),
      terminal.parser.registerOscHandler(777, () => { attention(); return true }),
      shell.terminal.onExit(() => this.dispose()),
    ]
    for (const hook of hooks) this.disposeHooks.push(() => hook.dispose())
  }

  getSnapshot() { return this.snapshot }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  rename(title: string) {
    this.custom = title
    this.publish({})
  }

  private automaticTitle({ cwd, program }: Snapshot) {
    if (this.applicationTitle) return this.applicationTitle
    if (program) return program.split('\n', 1)[0]!
    if (!this.reported) return this.shell.name
    return cwd === this.shell.home ? '~' : basename(cwd) || cwd
  }

  private publish(change: Partial<Snapshot>) {
    const next = { ...this.snapshot, ...change }
    next.title = this.custom || this.automaticTitle(next)
    if ((Object.keys(next) as (keyof Snapshot)[]).every(key => next[key] === this.snapshot[key])) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }

  dispose() {
    for (const dispose of this.disposeHooks.splice(0)) dispose()
    this.listeners.clear()
  }
}
