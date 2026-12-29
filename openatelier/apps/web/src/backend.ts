/** Loaded by the guard, which starts this process again if it fails. */
import type { Context } from '@openatelier/backend-core-guard'
import { startWeb } from './server.ts'

let starting: ReturnType<typeof startWeb> | undefined

export async function start({ args, guard, onOpen }: Context) {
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
