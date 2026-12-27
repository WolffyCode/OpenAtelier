import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { vi, type TestContext } from 'vitest'
import type { BackendAddress, OaCommandRoute } from '@openatelier/backend-contract'
import type { OaParts } from '../src/oa/contract.ts'
import { listenOa } from '../src/oa/index.ts'
import type { Kernel, KernelProcess } from '../src/kernel/contract.ts'

/** @param context Owner of the temporary data root.
 * @returns A private command service and a kernel whose dedicated channels echo opaque bytes.
 */
export function fixture(context: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'oa-'))
  const run = join(root, 'run')
  const file = join(run, 'backend.json')
  const path = join(run, 'oa.sock')
  mkdirSync(run, { mode: 0o755 })
  context.onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const record: KernelProcess = {
    pid: process.pid, uid: process.getuid?.() ?? 0, hostname: hostname(), serverId: 'sample',
    startedAt: new Date().toISOString(), desktopManaged: true,
  }
  const openChannel = vi.fn<Kernel['openChannel']>(async () => ({ channel: new PassThrough(), process: record }))
  const connect = vi.fn<Kernel['connect']>()
  const restart = vi.fn<Kernel['restart']>()
  const kernel: OaParts['kernel'] = {
    home: join(root, 'paseo'), status: { state: 'online', version: 'test' }, process: record,
    openChannel, connect, restart, observe: vi.fn<Kernel['observe']>(),
  }
  const parts: OaParts = {
    root, kernel, config: { get: vi.fn(), patch: vi.fn() }, getAgent: vi.fn(), openInWindow: vi.fn(),
  }
  const log = vi.fn<(code: string) => void>()
  async function start(input = parts) {
    const stop = await listenOa(input, log)
    context.onTestFinished(stop)
    const address = JSON.parse(readFileSync(join(input.root, 'run', 'backend.json'), 'utf8')) as BackendAddress
    return address.socket
  }
  async function send(data: string) {
    const socket = createConnection(path)
    await once(socket, 'connect')
    socket.write(data)
    socket.setEncoding('utf8')
    let result = ''
    for await (const chunk of socket) result += String(chunk)
    return result
  }
  async function command(...argv: string[]): Promise<OaCommandRoute> {
    const text = await send(JSON.stringify({ argv, cwd: root }) + '\n')
    return JSON.parse(text) as OaCommandRoute
  }
  async function offer() {
    const result = await command('ls')
    if (result.kind !== 'forward') throw new Error('A private directory was expected')
    const pid = join(result.home, 'paseo.pid')
    const lock = JSON.parse(readFileSync(pid, 'utf8')) as { listen: string; ownerEndpoint: string; pid: number }
    return { home: result.home, pid, lock }
  }
  return { root, run, path, file, log, record, kernel, connect, restart, openChannel, parts, start, send, command, offer }
}
