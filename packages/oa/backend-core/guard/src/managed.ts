import { rmSync } from 'node:fs'
import { Channel, endpoint } from './channel.ts'
import { failure, GuardError } from './errors.ts'
import { launch } from './launch.ts'
import { alive, enforceStop, identity, readProcesses } from './process.ts'
import type { Address, Boot, Context, Program } from './types.ts'

/** A name stays occupied from spawn through confirmed exit, including startup and shutdown. */
export class Managed {
  readonly address: Address
  readonly ready: Promise<void>
  private readonly exited: Promise<string>
  readonly observed: ReturnType<Managed['observeExit']>
  private readonly connection: Promise<Channel>
  stopping?: Promise<void>
  started = false

  private constructor(address: Address, listening: Promise<Address>, exited?: Promise<string>) {
    this.address = address
    this.connection = listening.then(() => new Channel(address.path))
    this.ready = this.connection.then(async (link) => {
      await link.request({ type: 'claim' })
      this.started = true
    })
    this.exited = exited ?? this.connection.then(async (link) => {
      await link.done
      return '连接断开，退出码未知'
    })
    this.observed = this.observeExit()
  }

  static attach(address: Address) {
    if (!alive(address)) throw new GuardError('进程已经退出')
    return new Managed(address, Promise.resolve(address))
  }

  static start(root: string, guard: string, spec: Program, options: Pick<Context, 'mode' | 'updateFailed' | 'previousExit'>) {
    const { env, ...program } = spec
    const boot: Boot = { root, guard, ...program, ...options, path: endpoint(root) }
    const entry = new URL(`./worker.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
    const { child, opened, exited } = launch<Address>(entry, boot, env, root)
    child.unref()
    return new Managed({ ...identity(child.pid!), path: boot.path }, opened, exited)
  }

  private async observeExit() {
    const reason = await this.exited
    const { pid, started } = this.address
    const observedAt = Date.now() * 1000
    // For adopted workers a disconnected socket alone is not proof of death.
    const confirmed = !alive(this.address, await readProcesses(pid))
    return { reason, observation: confirmed ? { pid, started, observedAt } : null }
  }

  async request<T>(body: unknown) {
    await this.ready
    return (await this.connection).request<T>(body)
  }

  async detach() {
    const channel = await this.connection
    channel.close()
  }

  stop() { return this.stopping ??= this.shutdown() }

  private async shutdown() {
    const stopped = enforceStop(this.address)
    try {
      const link = await this.connection
      await Promise.race([link.request({ type: 'stop' }), stopped])
    } catch (error) {
      if (alive(this.address)) throw new GuardError(`进程未接受停止请求：${failure(error)}`)
    }
    await stopped
    rmSync(this.address.path, { force: true })
  }
}
