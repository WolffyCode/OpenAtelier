import { rmSync } from 'node:fs'
import { Channel, endpoint, failure, GuardError, launch } from './channel.ts'
import { alive, waitForExit } from './process.ts'
import type { Address, Boot, Context, Program } from './types.ts'

export class Managed {
  readonly address: Address
  readonly link: Channel

  private constructor(address: Address) {
    this.address = address
    this.link = new Channel(address.path)
  }

  static async attach(address: Address) {
    if (!alive(address)) throw new Error('进程已经退出')
    const managed = new Managed(address)
    try {
      await managed.link.request({ type: 'claim' })
      return managed
    } catch (error) {
      managed.link.close()
      throw error
    }
  }

  static async start(root: string, guard: string, spec: Program, mode: Context['mode']) {
    const { env, ...program } = spec
    const boot: Boot = { root, guard, ...program, mode, path: endpoint(root) }
    const entry = new URL(`./worker.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
    try {
      const address = await launch<Address>(entry, boot, env)
      return await Managed.attach(address)
    } catch (error) {
      rmSync(boot.path, { force: true })
      throw new GuardError(`启动失败：${failure(error)}`)
    }
  }

  async stop() {
    this.link.close()
    await waitForExit(this.address)
    rmSync(this.address.path, { force: true })
  }
}
