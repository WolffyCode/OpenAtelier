import { appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { failure } from './channel.ts'
import { alive } from './process.ts'
import { Managed } from './managed.ts'
import type { Address, Context, Decision, Launch, Opening, Program } from './types.ts'

export class Supervisor {
  private readonly workers = new Map<string, Managed>()
  private readonly starting = new Map<string, Promise<Managed>>()
  private readonly crashes: number[] = []
  private readonly config: Launch
  private readonly path: string
  private state: 'running' | 'transferring' | 'quitting' = 'running'

  constructor(config: Launch, path: string) {
    this.config = config
    this.path = path
  }

  private log(reason: string) {
    appendFileSync(join(this.config.root, 'logs', 'guard.log'), `${new Date().toISOString()} ${reason}\n`, { mode: 0o600 })
  }

  get(name: string) {
    const worker = this.workers.get(name)
    if (!worker || !alive(worker.address)) return null
    const { pid, started } = worker.address
    return { pid, started }
  }

  async start(name: string, spec: Program, mode: Context['mode'] = 'fresh') {
    if (this.state !== 'running') throw new Error('看守正在退出或交接')
    const current = this.get(name)
    if (current) return current
    const pending = this.starting.get(name) ?? this.spawn(name, spec, mode)
    this.starting.set(name, pending)
    try {
      const { pid, started } = (await pending).address
      return { pid, started }
    } finally {
      this.starting.delete(name)
    }
  }

  private async spawn(name: string, spec: Program, mode: Context['mode']) {
    const worker = await Managed.start(this.config.root, this.path, spec, mode)
    this.track(name, worker)
    return worker
  }

  private track(name: string, worker: Managed) {
    this.workers.set(name, worker)
    void worker.link.done.then(async () => {
      if (this.workers.get(name) !== worker) return
      this.workers.delete(name)
      rmSync(worker.address.path, { force: true })
      if (name === 'backend' && this.state === 'running') await this.restart()
    })
  }

  private async restart() {
    const now = performance.now()
    this.crashes.push(now)
    while (this.crashes[0]! <= now - 60_000) this.crashes.shift()
    if (this.crashes.length >= 3) {
      this.log('后台一分钟内意外退出三次，停止重启')
      return
    }
    try {
      await this.start('backend', this.config.backend, 'resume')
    } catch (error) {
      this.log(`后台重启失败：${failure(error)}`)
      if (this.state === 'running') await this.restart()
    }
  }

  async open(event: Opening): Promise<Decision> {
    if (this.state !== 'running') throw new Error('正在退出或交接')
    if (!this.get('backend')) {
      this.crashes.length = 0
      await this.start('backend', this.config.backend, 'resume')
    }
    return this.workers.get('backend')!.link.request(event)
  }

  async stop(name: string) {
    const pending = this.starting.get(name)
    const worker = this.workers.get(name) ?? await pending?.catch((error) => {
      this.log(`等候启动时进程退出：${failure(error)}`)
      return undefined
    })
    if (!worker) return
    this.workers.delete(name)
    await worker.stop()
  }

  async quit() {
    this.state = 'quitting'
    const names = new Set([...this.workers.keys(), ...this.starting.keys()])
    names.delete('backend')
    await Promise.all([...names].map(name => this.stop(name)))
    await this.stop('backend')
  }

  async prepare(decision: NonNullable<Decision>) {
    if (this.state !== 'running') throw new Error('正在退出或交接')
    this.state = 'transferring'
    await this.stop('backend')
    await Promise.all(decision.stop.map(name => this.stop(name)))
    await Promise.all(this.starting.values())
    const workers: [string, Address][] = []
    for (const [name, worker] of this.workers) {
      await worker.link.request({ type: 'handover' })
      workers.push([name, worker.address])
    }
    return workers
  }

  async adopt(workers: [string, Address][]) {
    for (const [name, address] of workers) {
      const worker = await Managed.attach(address)
      this.track(name, worker)
    }
    await this.start('backend', this.config.backend, 'resume')
  }

  async settle() {
    for (const [name, worker] of this.workers) {
      if (name !== 'backend') await worker.link.request({ type: 'settled' })
    }
  }

  detach(names: string[]) {
    for (const name of names) {
      const worker = this.workers.get(name)
      this.workers.delete(name)
      worker?.link.close()
    }
  }

  async rollback() {
    if (this.state !== 'transferring') return
    this.log('更新没成，还是旧版本')
    const workers: [string, Address][] = []
    for (const [name, worker] of this.workers) workers.push([name, worker.address])
    for (const [name, address] of workers) {
      // Reclaim before closing the previous connection: the new guard may never have reached this worker.
      const worker = await Managed.attach(address)
      this.detach([name])
      this.track(name, worker)
    }
    this.state = 'running'
    await this.start('backend', this.config.backend, 'resume')
    await this.settle()
  }
}
