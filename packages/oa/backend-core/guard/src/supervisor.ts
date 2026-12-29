import { rmSync } from 'node:fs'
import { failure, GuardError } from './errors.ts'
import { appendLog } from './log.ts'
import { alive, type Identity } from './process.ts'
import { Managed } from './managed.ts'
import type { Address, Context, Decision, ExitObservation, Launch, Program } from './types.ts'

const crashWindowMs = 60_000
const crashLimit = 3
const replyMs = 10_000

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
  private state: 'running' | 'transferring' | 'quitting' | 'retired' = 'running'

  constructor(config: Launch, path: string) {
    this.config = config
    this.path = path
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

  private requireRunning() {
    if (this.state !== 'running') throw new GuardError('看守正在退出或交接')
  }

  async start(name: string, spec: Program, mode: Context['mode'] = 'fresh', updateFailed = false): Promise<Identity> {
    this.requireRunning()
    const current = this.workers.get(name)
    if (current?.stopping) {
      await current.stopping
      return this.start(name, spec, mode, updateFailed)
    }
    if (current) {
      await current.ready
      const active = this.get(name)
      if (active) return active
      await current.observed
      return this.start(name, spec, mode, updateFailed)
    }
    const previousExit = this.exits.get(name) ?? null
    const worker = Managed.start(this.config.root, this.path, spec, { mode, updateFailed, previousExit })
    this.workers.set(name, worker)
    try {
      await worker.ready
    } catch (error) {
      this.log(`${name} 启动失败：${failure(error)}`)
      await this.stop(name)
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
        await this.start('backend', this.config.backend, 'resume')
        return
      } catch (error) {
        this.log(`后台重启失败：${failure(error)}`)
      }
    }
  }

  /** A backend that never answers must not hold up the launcher, or an update whose old version has stopped. */
  async open() {
    const backend = await this.backend()
    const timeout = Promise.withResolvers<never>()
    const timer = setTimeout(() => timeout.reject(new GuardError('后台一直没有回答')), replyMs)
    try {
      return await Promise.race([backend.request<unknown>({ type: 'opened' }), timeout.promise])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Has no deadline, because the answer may come from a person. */
  async update(versions: Launch['versions']) {
    const backend = await this.backend()
    return backend.request<Decision>({ type: 'update', versions })
  }

  private async backend() {
    this.requireRunning()
    if (!this.get('backend')) {
      this.crashes.reset()
      await this.start('backend', this.config.backend, 'resume')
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

  async prepare(decision: NonNullable<Decision>) {
    this.requireRunning()
    this.state = 'transferring'
    await this.stop('backend')
    await Promise.all(decision.stop.map(name => this.stop(name)))
    const workers: [string, Address][] = []
    for (const [name, worker] of this.workers) {
      if (this.state !== 'transferring') throw new GuardError('正在退出')
      if (worker.stopping) {
        await worker.stopping
        continue
      }
      await worker.request({ type: 'handover' })
      workers.push([name, worker.address])
    }
    return workers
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
      await worker.ready
      this.monitor(name, worker)
      return worker
    } finally {
      await previous?.detach()
    }
  }

  async adopt(workers: [string, Address][]) {
    for (const [name, address] of workers) {
      this.requireRunning()
      await this.claim(name, address)
    }
    await this.start('backend', this.config.backend, 'resume')
  }

  async settle() {
    for (const [name, worker] of this.workers) {
      this.requireRunning()
      if (name !== 'backend') await worker.request({ type: 'settled' })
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

  async rollback() {
    if (this.state !== 'transferring') return
    this.log('更新没成，还是旧版本')
    for (const [name, worker] of [...this.workers]) {
      if (this.state !== 'transferring') return
      try {
        // This worker belongs to us again even if the backend never starts.
        const reclaimed = await this.claim(name, worker.address)
        if (this.state !== 'transferring') return
        await reclaimed.request({ type: 'settled' })
      } catch (error) {
        this.log(`${name} 无法接回：${failure(error)}`)
        this.detach([name])
      }
    }
    if (this.state !== 'transferring') return
    this.state = 'running'
    try {
      await this.start('backend', this.config.backend, 'resume', true)
    } catch (error) {
      this.log(`旧后台恢复失败：${failure(error)}`)
    }
  }
}
