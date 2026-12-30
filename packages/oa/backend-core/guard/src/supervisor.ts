import { rmSync } from 'node:fs'
import { monotonicMs } from './clock.ts'
import { failure, GuardError } from './errors.ts'
import { verifyInstallation, verifyNode } from './launch.ts'
import { appendLog } from './log.ts'
import { alive, type Identity } from './process.ts'
import { Managed } from './managed.ts'
import type { Address, ExitObservation, Launch, Program, Transfer } from './types.ts'

const crashWindowMs = 60_000
const crashLimit = 3
const replyMs = 10_000
const answerMs = 2_000
const awakeEveryMs = 1_000

/** Stops waiting, not the request: what was sent stays queued, in order, for a program that answers later. */
async function within<T>(request: Promise<T>, ms: number) {
  const timeout = Promise.withResolvers<undefined>()
  const timer = setTimeout(() => timeout.resolve(undefined), ms)
  try {
    return await Promise.race([request.then(value => ({ value })), timeout.promise])
  } finally {
    clearTimeout(timer)
  }
}

export class Crashes {
  private times: number[] = []
  reset() { this.times = [] }
  record(now: number) {
    this.times = this.times.filter(time => time > now - crashWindowMs)
    this.times.push(now)
    return this.times.length >= crashLimit
  }
}

export class Supervisor {
  private readonly workers = new Map<string, Managed>()
  private readonly crashes = new Crashes()
  private readonly exits = new Map<string, ExitObservation>()
  private readonly claims = new Map<string, Promise<Managed>>()
  private readonly config: Launch
  private readonly path: string
  /** No later than the moment a backend that was up let go of its port, unless it was told to exit by someone else. */
  private backendGoneAt: number | null = null
  private awakeAt = monotonicMs()
  private state: 'running' | 'transferring' | 'quitting' | 'retired' = 'running'

  constructor(config: Launch, path: string) {
    this.config = config
    this.path = path
    setInterval(() => {
      // After a suspension this timer runs before the exits that happened meanwhile. They must still find the old time.
      setImmediate(() => { this.awakeAt = monotonicMs() })
    }, awakeEveryMs).unref()
  }

  private log(reason: string) {
    try {
      appendLog(this.config.root, 'guard', reason)
    } catch (error) {
      // Reporting a crash must not trigger another crash.
      process.stderr.write(`看守日志写入失败：${failure(error)}\n`)
    }
  }

  get(name: string) {
    const worker = this.workers.get(name)
    if (!worker?.started || !alive(worker.address)) return null
    const { pid, started } = worker.address
    return { pid, started }
  }

  /** A new backend may arrive while its predecessor's start or stop is still in flight. */
  async settled(name: string) {
    for (;;) {
      const worker = this.workers.get(name)
      if (!worker) return null
      if (worker.stopping) {
        await worker.stopping
        if (this.workers.get(name) === worker) return null
      } else if (!worker.started) await worker.ready
      else return this.get(name)
    }
  }

  private requireRunning() {
    if (this.state !== 'running') throw new GuardError('看守正在退出或交接')
  }

  async start(name: string, spec: Program): Promise<Identity> {
    this.requireRunning()
    if (spec.node !== undefined) verifyNode(this.config, name, spec.node, spec.program)
    const current = this.workers.get(name)
    if (current?.stopping) {
      await current.stopping
      return this.start(name, spec)
    }
    if (current) {
      try { await current.ready } catch {
        // That failure belongs to the caller of the earlier launch, which may be a backend that is gone by now.
        await this.stop(name)
        return this.start(name, spec)
      }
      const active = this.get(name)
      if (active) return active
      await current.observed
      return this.start(name, spec)
    }
    const previousExit = this.exits.get(name) ?? null
    verifyInstallation(this.config.installed)
    const worker = Managed.start(this.config.root, this.path, spec, {
      previousExit, goneAt: name === 'backend' ? this.backendGoneAt : null,
    })
    this.workers.set(name, worker)
    if (name === 'backend') {
      void worker.exited.then(() => {
        if (worker.started && !worker.stopping) this.backendGoneAt = this.awakeAt
      })
    }
    try {
      await worker.ready
    } catch (error) {
      this.log(`${name} 启动失败：${failure(error)}`)
      await this.stop(name)
      // It may have failed because it could not revoke what the previous backend had granted.
      if (name === 'backend') this.backendGoneAt = null
      throw new GuardError(`启动失败：${failure(error)}`)
    }
    if (worker.stopping) throw new GuardError('启动已取消')
    this.exits.delete(name)
    this.monitor(name, worker)
    const { pid, started } = worker.address
    return { pid, started }
  }

  private monitor(name: string, worker: Managed) {
    void worker.observed.then(async ({ reason, observation }) => {
      if (this.workers.get(name) !== worker || worker.stopping) return
      this.workers.delete(name)
      if (observation) this.exits.set(name, observation)
      this.log(`${name} 意外退出：${reason}`)
      rmSync(worker.address.path, { force: true })
      if (name === 'backend') await this.restart()
    })
  }

  private async restart() {
    while (this.state === 'running') {
      if (this.crashes.record(performance.now())) {
        this.log('后台一分钟内意外退出三次，停止重启')
        return
      }
      try {
        await this.start('backend', this.config.backend)
        return
      } catch (error) {
        this.log(`后台重启失败：${failure(error)}`)
      }
    }
  }

  async open() {
    const backend = await this.backend()
    const answer = await within(backend.request({ type: 'opened' }), replyMs)
    if (!answer) throw new GuardError('后台一直没有回答')
    return answer.value
  }

  async replace(allowUnresponsive: boolean) {
    this.requireRunning()
    // If the previous backend is already down, there are no connected pages to save.
    const backend = this.workers.get('backend')
    if (!backend) return
    try {
      const answer = await within(backend.request({ type: 'replace' }), replyMs)
      if (answer) return
    } catch (error) {
      if (error instanceof GuardError && error.code === 'oa:launch.unsaved') throw error
      this.log(`旧后台未能回复保存请求，取消交接：${failure(error)}`)
      throw new GuardError('后台没有回应，先不换新版。等一会儿再试一次。', 'oa:launch.unsaved')
    }
    // Only the timer can reach this point. A refusal or a broken channel never grants a handover.
    if (!allowUnresponsive) {
      throw new GuardError('后台没有回应，先不换新版。等一会儿再试一次；一直这样，可以仍然换新版，还没存的改动可能会丢，终端不受影响。', 'oa:launch.unresponsive')
    }
    this.log('后台十秒未回应，按本次确认继续换版')
  }

  private async backend() {
    this.requireRunning()
    if (!this.get('backend')) {
      this.crashes.reset()
      await this.start('backend', this.config.backend)
    }
    return this.workers.get('backend')!
  }

  stopNamed(name: string) {
    this.requireRunning()
    return this.stop(name)
  }

  private async stop(name: string) {
    const worker = this.workers.get(name)
    if (!worker) return
    if (name === 'backend' && this.get(name) && !worker.stopping) this.backendGoneAt = monotonicMs()
    await worker.stop()
    if (this.workers.get(name) === worker) this.workers.delete(name)
  }

  async quit() {
    if (this.state === 'retired') return
    const reclaim = this.state === 'transferring'
    this.state = 'quitting'
    const names = [...this.workers.keys()].filter(name => name !== 'backend')
    await Promise.all(names.map(async (name) => {
      const worker = this.workers.get(name)!
      if (reclaim && !worker.stopping && alive(worker.address)) {
        await (this.claims.get(name) ?? this.claim(name, worker.address))
      }
      await this.stop(name)
    }))
    await this.stop('backend')
  }

  async prepare(): Promise<Transfer> {
    this.requireRunning()
    this.state = 'transferring'
    await this.stop('backend')
    const workers: [string, Address][] = []
    for (const [name, worker] of this.workers) {
      if (this.state !== 'transferring') throw new GuardError('正在退出')
      if (worker.stopping) {
        await worker.stopping
        continue
      }
      try {
        // A suspended worker reads this before it sees the connection close, so its programs survive the change.
        await within(worker.announce('handover'), answerMs)
        workers.push([name, worker.address])
      } catch (error) {
        if (alive(worker.address)) throw error
        this.log(`${name} 在交接前已退出：${failure(error)}`)
      }
    }
    return { state: 'transfer', workers, backendGoneAt: this.backendGoneAt }
  }

  private claim(name: string, address: Address) {
    const pending = this.connect(name, address).finally(() => this.claims.delete(name))
    this.claims.set(name, pending)
    return pending
  }

  private async connect(name: string, address: Address) {
    const previous = this.workers.get(name)
    const worker = Managed.attach(address)
    this.workers.set(name, worker)
    try {
      if (!await within(worker.ready, answerMs)) this.log(`${name} 没有回答，保留着等它恢复`)
      this.monitor(name, worker)
      return worker
    } finally {
      await previous?.detach()
    }
  }

  async adopt({ workers, backendGoneAt }: Transfer) {
    this.backendGoneAt = backendGoneAt
    for (const [name, address] of workers) {
      this.requireRunning()
      try {
        await this.claim(name, address)
      } catch (error) {
        if (alive(address)) throw error
        this.log(`${name} 在交接中已退出：${failure(error)}`)
        this.detach([name])
      }
    }
  }

  async settle() {
    for (const [name, worker] of this.workers) {
      if (this.state !== 'running') return
      try {
        // One that has not answered the claim would only use up more of the time in which logins can resume.
        await within(worker.announce('settled'), worker.started ? answerMs : 0)
      } catch (error) {
        // The lease already changed hands. One failed peer cannot undo the others' claims.
        this.log(`${name} 未收到交接结束通知：${failure(error)}`)
        if (this.workers.get(name) === worker) this.detach([name])
      }
    }
  }

  detach(names: string[]) {
    for (const name of names) {
      const worker = this.workers.get(name)
      this.workers.delete(name)
      void worker?.detach()
    }
  }

  retire() {
    this.state = 'retired'
    this.detach([...this.workers.keys()])
  }

  async reclaim() {
    if (this.state !== 'transferring') return
    this.log('交接前新看守已断开，接回原来的程序')
    for (const [name, worker] of [...this.workers]) {
      if (this.state !== 'transferring') return
      try {
        // This worker belongs to us again even if the backend never starts.
        const reclaimed = await this.claim(name, worker.address)
        if (this.state !== 'transferring') return
        await within(reclaimed.announce('settled'), answerMs)
      } catch (error) {
        this.log(`${name} 无法接回：${failure(error)}`)
        this.detach([name])
      }
    }
    if (this.state !== 'transferring') return
    this.state = 'running'
    try {
      await this.start('backend', this.config.backend)
    } catch (error) {
      this.log(`旧后台恢复失败：${failure(error)}`)
    }
  }
}
