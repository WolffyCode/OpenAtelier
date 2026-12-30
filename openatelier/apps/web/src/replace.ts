import type { ApplicationUpdate, LayoutSaved, Source } from '@openatelier/contracts-backend'

const saveTimeoutMs = 5_000
type Page = { client: boolean; receipt: string; notify(): void }
type Round = { waiting: Map<string, Page>; failed: Page[]; silent: Page[]; finish(): void }

function warning(pages: Page[], silent: boolean) {
  if (!pages.length) return ''
  const clients = pages.filter(page => page.client).length
  const count = (n: number, kind: string) => n === 0 ? '' : (n === 1 ? '一个' : ` ${n} 个`) + kind + '窗口'
  const who = [count(pages.length - clients, '浏览器'), count(clients, '客户端')].filter(Boolean).join('和')
  const where = pages.length === 1 ? '那个窗口' : '这些窗口'
  if (!silent) return `有${who}的改动没存上，先不换新版。到${where}存好，再试一次。`
  const what = pages.length === 1 ? '它' : '它们'
  return `有${who}没有回应，先不换新版。到${where}看一眼；里面没有要留的内容，可以关掉${what}，再试一次。`
}

export class Replacement {
  private readonly pages = new Set<Page>()
  private pending: Round | undefined
  private reason: string | undefined

  deferred = (reason?: string) => {
    if (this.reason === reason) return
    this.reason = reason
    if (!this.pending) for (const page of this.pages) page.notify()
  }

  source = ({ client }: { client: boolean }): Source<ApplicationUpdate> => {
    const page: Page = { client, receipt: crypto.randomUUID(), notify() {} }
    return {
      getSnapshot: () => this.pending?.waiting.has(page.receipt) ? { state: 'saving', page: page.receipt }
        : this.reason ? { state: 'deferred', page: page.receipt, message: this.reason } : null,
      subscribe: (changed) => {
        page.notify = changed
        this.pages.add(page)
        return () => {
          this.pages.delete(page)
          this.answer(page.receipt, 'silent')
        }
      },
    }
  }

  private answer(receipt: string, result: 'saved' | 'failed' | 'silent') {
    const round = this.pending
    const page = round?.waiting.get(receipt)
    if (!round || !page) return
    round.waiting.delete(receipt)
    if (result !== 'saved') round[result].push(page)
    if (!round.waiting.size) round.finish()
  }

  saved = ({ page, saved }: LayoutSaved) => {
    this.answer(page, saved ? 'saved' : 'failed')
    return {}
  }

  /** The guard serializes handovers. Pages opened during this one join the next round. */
  prepare = async () => {
    if (!this.pages.size) return
    const { promise, resolve } = Promise.withResolvers<void>()
    const waiting = new Map<string, Page>()
    for (const page of this.pages) {
      page.receipt = crypto.randomUUID()
      waiting.set(page.receipt, page)
    }
    const round: Round = { waiting, failed: [], silent: [], finish: resolve }
    this.pending = round
    const timer = setTimeout(() => {
      for (const receipt of waiting.keys()) this.answer(receipt, 'silent')
    }, saveTimeoutMs)
    try {
      for (const page of waiting.values()) page.notify()
      await promise
      const message = [warning(round.failed, false), warning(round.silent, true)].filter(Boolean).join('\n')
      if (message) throw new Error(message)
    } finally {
      clearTimeout(timer)
      this.pending = undefined
      for (const page of this.pages) page.notify()
    }
  }
}

export const replacement = new Replacement()
