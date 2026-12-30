import { appendFileSync, constants, existsSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { guardClient, type Context } from '@openatelier/backend-core-guard'
import { solarizedDark } from '@openatelier/contracts-backend'
import { openTerminalLink, type TerminalLink } from '../src/link/index.ts'
import { fakeLayout, options } from './link-worker.ts'

let link: TerminalLink | undefined
const id = 'counter'

async function startAttempt(root: string) {
  const path = join(root, 'fault')
  const fault = existsSync(path) ? readFileSync(path, 'utf8') : ''
  appendFileSync(join(root, 'attempts'), `${fault || 'ok'}\n`)
  if (fault === 'error') throw Object.assign(new Error(), { code: 'oa:error.invalid' })
  if (fault === 'hang') while (existsSync(path)) await delay(50)
  // Like the runtime, acquire Darwin's exclusive lock without waiting for its owner.
  const O_EXLOCK = 0x20
  openSync(join(root, 'backend.lock'), constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o600)
}

async function attach(terminal: TerminalLink, root: string, fresh: boolean) {
  if (fresh) await terminal.create(options(root, id))
  const result = Promise.withResolvers<number>()
  let screen = ''
  let sequence = 0
  const view = await terminal.attach(id, (frame) => {
    if (frame.type === 'size') return
    sequence = frame.sequence
    screen += frame.text
    const found = /tick:(\d+):\d+#/.exec(screen)
    if (found) result.resolve(Number(found[1]))
  })
  try {
    await view.input({ type: 'processed', sequence })
    if (fresh) await view.input({ type: 'text', text:
      'zmodload zsh/zselect; for ((i=1;;i++)); do print "$$:$i" >> ~/counts; print "tick:$$:$i#"; zselect -t 5; done\r',
    })
    return await result.promise
  } finally { view.close() }
}

export async function start({ root, guard, onOpen }: Context) {
  if (existsSync(join(root, 'counts'))) await startAttempt(root)
  const terminal = await openTerminalLink({
    root, guard: guardClient(guard), layout: fakeLayout([id]), palette: solarizedDark,
    prepare: () => ({
      version: 'counter',
      program: { program: join(import.meta.dirname, '../src/host/worker.ts'), args: ['counter'], env: {}, input: null },
    }),
    report(error) { throw error },
  })
  link = terminal
  const isFirst = !terminal.has(id)
  onOpen(async () => {
    const path = join(root, 'fault')
    if (existsSync(path) && readFileSync(path, 'utf8') === 'mute') await new Promise<never>(() => {})
    return attach(terminal, root, isFirst)
  })
}

export async function stop() { link?.dispose() }
