import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { guardClient, type Context } from '@openatelier/backend-core-guard'
import type { Shadow } from '../src/host/screen.ts'
import type { openShell } from '../src/host/shell.ts'
import { listenTerminal } from '../src/host/listener.ts'
import { openTerminalLink } from '../src/link/index.ts'
import { palette } from './screen-helpers.ts'

export function options(root: string, id: string) {
  const cwd = join(root, id)
  mkdirSync(cwd, { recursive: true })
  return { id, cwd, shell: '/bin/zsh', title: id, cols: 80, rows: 24, history: 10_000, notice: null, env: environment(root) }
}

export function fakeLayout(initial: string[] | null) {
  let ids = initial
  let revision = 0
  const listeners = new Set<() => void>()
  const source = {
    getSnapshot() {
      if (ids === null) return null
      return { revision, tabs: ids.map(id => ({ id, kind: 'oa:terminal' })) }
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return {
    openTabs: () => source,
    async save(next: string[] | null) {
      ids = next
      revision++
      await Promise.all([...listeners].map(listener => listener()))
    },
  }
}

function environment(root: string) {
  return { HOME: root, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }
}

export function program(root: string, version: string) {
  return { program: import.meta.filename, args: [version], input: null, env: environment(root) }
}

// The prompt implementation is independent of transport and lifecycle.
class TestPrompt {
  private title: string
  private readonly cwd: string
  private listener?: () => void

  constructor(shell: ReturnType<typeof openShell>, _shadow: Shadow, title: string) {
    this.title = title
    this.cwd = join(process.cwd(), title)
    const close = shell.close
    shell.close = async () => {
      const attempts = join(this.cwd, 'attempts')
      const first = !existsSync(attempts)
      appendFileSync(attempts, 'close\n')
      if (existsSync(join(this.cwd, 'deny-close')) || (first && existsSync(join(this.cwd, 'fail-once')))) {
        throw new Error('模拟收尾失败')
      }
      return close()
    }
    // Keep test identities after the production record has been deleted by close or recovery.
    void shell.registered.then((leader) => {
      if (leader) appendFileSync('sessions', JSON.stringify(leader) + '\n')
    })
  }

  getSnapshot() {
    return { title: this.title, cwd: this.cwd, program: null, attention: false }
  }
  subscribe(listener: () => void) {
    this.listener = listener
    return () => { delete this.listener }
  }
  rename(title: string) {
    if (title === 'disconnect-before-reply') return host?.disconnect()
    this.title = title
    this.listener?.()
  }
  dispose() { delete this.listener }
}

let host: Awaited<ReturnType<typeof listenTerminal>> | undefined
let link: Awaited<ReturnType<typeof openTerminalLink>> | undefined

export async function start({ root, guard, args, mode, previousExit, onOpen }: Context) {
  const [role] = args
  if (role !== 'backend') {
    host = await listenTerminal({ root, previousExit, version: role!, Prompt: TestPrompt })
    process.on('SIGUSR2', () => host?.disconnect())
    return
  }
  const isResumed = mode() === 'resume'
  let isFirstLaunch = !isResumed
  onOpen(async () => {
    // The scenario waits for the test's own second launch.
    if (isFirstLaunch) {
      isFirstLaunch = false
      return
    }
    const layout = fakeLayout(isResumed ? ['kept'] : ['kept', 'removed'])
    link = await openTerminalLink({
      root, guard: guardClient(guard), layout, palette, report: console.error,
      prepare: () => ({ version: 'one', program: program(root, 'one') }),
    })
    if (isResumed) {
      const pid = readFileSync(join(root, 'kept', 'children'), 'utf8').trim()
      let restored = false
      const view = await link.attach('kept', (frame) => {
        if (frame.type === 'screen') restored = frame.text.includes('before:' + pid)
      })
      if (!restored) throw new Error('没有接回原来的画面')
      await view.input({ type: 'text', text: 'print -r -- "after:$$" > result\r' })
      return
    }
    await link.create(options(root, 'kept'))
    await link.create(options(root, 'removed'))
    let output = ''
    let sequence = 0
    const view = await link.attach('kept', (frame) => {
      if (frame.type === 'size') return
      output += frame.text
      sequence = frame.sequence
    })
    await view.input({ type: 'processed', sequence })
    const path = join(root, 'kept', 'children')
    const end = performance.now() + 5000
    while (!existsSync(path)) {
      if (performance.now() > end) throw new Error('zsh 未启动')
      await delay(10)
    }
    await view.input({ type: 'text', text: 'print -r -- "before:$$"\r' })
    const pid = readFileSync(path, 'utf8').trim()
    while (!output.includes('before:' + pid)) {
      if (performance.now() > end) throw new Error('未收到输出')
      await delay(10)
    }
    await layout.save(['kept'])
  })
}

export async function stop() {
  link?.dispose()
  await host?.dispose()
}
