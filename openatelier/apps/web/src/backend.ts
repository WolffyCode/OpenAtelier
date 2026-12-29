/** Loaded by the guard, which starts this process again if it fails. */
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'
import type { Context } from '@openatelier/backend-core-guard'
import { startWeb } from './server.ts'

let starting: ReturnType<typeof startWeb> | undefined

/** The guard gives this process no output, so what other modules report would be lost. */
function keepReports(root: string) {
  const directory = join(root, 'logs')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  function report(...values: unknown[]) {
    try {
      appendFileSync(join(directory, 'backend.log'), `${new Date().toISOString()} ${format(...values)}\n`, { mode: 0o600 })
    } catch {
      // A full disk must not stop the application, and there is nowhere left to say so.
    }
  }
  console.warn = report
  console.error = report
}

export async function start({ args, root, guard, onOpen }: Context) {
  keepReports(root)
  const [file] = args
  starting = startWeb(file!, { guard })
  const app = await starting
  // Single use and short-lived. It travels only over private pipes and is never logged.
  onOpen(async () => app.issueLaunchUrl())
}

export async function stop() {
  const app = await starting
  await app?.close()
}
