import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TestContext } from 'vitest'

/** @param context Test owning the private home.
 * @returns Commands run in fresh processes with no inherited user configuration.
 */
export function fixture(context: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'oa-'))
  context.onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const run = join(root, 'run')
  mkdirSync(run)
  const env = { HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8' }
  const main = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
  const official = fileURLToPath(import.meta.resolve('@getpaseo/cli/dist/index.js'))
  function execute(entry: string, argv: readonly string[], extra: Record<string, string>) {
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
      const loader = entry === main ? ['--import', import.meta.resolve('tsx/esm')] : []
      const config = fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url))
      execFile(process.execPath, [...loader, entry, ...argv], {
        cwd: root, env: { ...env, TSX_TSCONFIG_PATH: config, ...extra }, timeout: 25_000, encoding: 'utf8',
      }, (error, stdout, stderr) => {
        if (error && (error.signal || typeof error.code !== 'number')) {
          reject(new Error(error.message, { cause: error }))
          return
        }
        resolve({ code: Number(error?.code ?? 0), stdout, stderr })
      })
    })
  }
  async function listen(name: string, accept: (socket: Socket) => void) {
    const path = join(root, name)
    const server = createServer(accept)
    server.listen(path)
    await once(server, 'listening')
    context.onTestFinished(() => server[Symbol.asyncDispose]())
    return path
  }
  async function daemon(name: string, accept: (socket: Socket) => void) {
    const home = join(root, name)
    mkdirSync(home)
    const listenPath = await listen(name + '.sock', accept)
    writeFileSync(join(home, 'paseo.pid'), JSON.stringify({
      pid: process.pid, uid: process.getuid?.() ?? 0, hostname: hostname(), startedAt: new Date().toISOString(),
      listen: listenPath, ownerEndpoint: 'unix://' + listenPath,
    }), { mode: 0o600 })
    return home
  }
  return {
    root, listen, daemon,
    publish: (socket: string) => { writeFileSync(join(run, 'backend.json'), JSON.stringify({ socket })) },
    oa: (args: readonly string[], extra: Record<string, string> = {}) => execute(main, args, { OA_DATA_ROOT: root, ELECTRON_RUN_AS_NODE: '1', ...extra }),
    original: (args: readonly string[]) => execute(official, args, {}),
  }
}
