import type { TabRecord } from '@openatelier/frontend-canvas'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import { Roster } from './roster.ts'
import { TerminalModel } from './terminal.ts'

export type { TerminalSnapshot, TerminalViewer } from './terminal.ts'
export type { TerminalModel }

/** What a view gets, the official one and one that replaces it alike. */
export type TerminalCommands = Pick<TerminalModel, 'getSnapshot' | 'subscribe' | 'attach' | 'commands'>

/** The canvas state shared by every component that waits for the user. Its dot is orange. */
const attentionStatus = '等你批准'

interface TabEvents {
  close(ids: ReadonlySet<string>): void
  patch(ids: ReadonlySet<string>, patch: Partial<TabRecord>): void
  status(ids: ReadonlySet<string>, title: string, status: string): void
}

/** One model for every terminal tab of the window, on whichever canvas and shown or not. */
export class Terminals {
  readonly exposed = ['getSnapshot', 'subscribe', 'attach', 'commands'] satisfies (keyof TerminalCommands)[]
  private readonly models = new Map<string, TerminalModel>()
  private readonly api: Business
  private readonly events: TabEvents
  private readonly roster: Roster

  constructor(api: Business, events: TabEvents) {
    this.api = api
    this.events = events
    this.roster = new Roster(api, () => this.refresh())
  }

  /** Also called after every reconnection, which is when a lost subscription is made again. */
  reconcile(tabs: TabRecord[]) {
    const open = new Set(tabs.map(tab => tab.id))
    for (const [id, model] of this.models) {
      if (open.has(id)) continue
      this.models.delete(id)
      model.dispose()
    }
    for (const tab of tabs) {
      const model = this.models.get(tab.id) ?? this.create(tab)
      this.models.set(tab.id, model)
      model.update(tab)
    }
    this.report()
    this.roster.follow()
  }

  private create(tab: TabRecord) {
    return new TerminalModel(tab, {
      api: this.api, roster: this.roster,
      save: (id, state) => this.events.patch(new Set([id]), { state: { ...state } }),
      close: id => this.events.close(new Set([id])),
    })
  }

  model(tab: TabRecord) { return this.models.get(tab.id) }

  private refresh() {
    for (const model of [...this.models.values()]) model.refresh()
    this.report()
  }

  private report() {
    for (const [id, model] of this.models) {
      this.events.status(new Set([id]), model.title, model.needsAttention ? attentionStatus : '')
    }
  }

  dispose() {
    this.roster.dispose()
    for (const model of this.models.values()) model.dispose()
    this.models.clear()
  }
}
