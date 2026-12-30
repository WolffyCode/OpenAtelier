import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { archive } from './actions.ts'
import { until, type Page } from './pair.ts'

export const preload = new URL('./disk.ts', import.meta.url)

export function disk(root: string, fault: 'before' | 'after' | 'full') {
  const command = root + '/disk-command'
  const reached = root + '/disk-paused'
  writeFileSync(command, JSON.stringify({ fault, file: archive(root) }), { flag: 'wx' })
  return {
    async reached() {
      await until('没有触发磁盘故障 ' + fault, () => existsSync(reached), 2500)
      assert.equal(readFileSync(reached, 'utf8'), fault)
    },
    release() { rmSync(command, { force: true }) },
  }
}

export function network() {
  let offline = false
  let disconnect!: () => Promise<void>
  let intercept = false
  let cutOnReconnect = false
  const dropped = Promise.withResolvers<void>()
  let cuts = 0
  const sent: string[] = []
  const batches = new Set<string>()
  return {
    async connect(page: Page) {
      await page.route('**/oa:wire/*', route => offline && route.request().method() === 'POST'
        ? route.abort('internetdisconnected') : route.continue())
      await page.routeWebSocket('**/oa:wire/*', socket => {
        const server = socket.connectToServer()
        disconnect = async () => {
          cuts++
          offline = true
          await Promise.all([socket.close(), server.close()])
        }
        socket.onMessage(async frame => {
          const message = frame.toString()
          if (cutOnReconnect && message.includes('oa:hello')) {
            cutOnReconnect = false
            await disconnect()
            offline = false
            return
          }
          const call = JSON.parse(message)
          if (call.method === 'oa:layout.edit') {
            const { pageId, sequence } = call.args[0]
            batches.add(pageId + '/' + sequence)
          }
          if (message.includes('断点甲')) {
            sent.push(message)
            if (intercept) {
              intercept = false
              await disconnect()
              dropped.resolve()
              return
            }
          }
          server.send(frame)
        })
      })
    },
    dropNext() { intercept = true },
    async dropped() { await until('发出的编辑未到网络断点', () => !intercept, 4000); await dropped.promise },
    cut: () => disconnect(),
    resume(twice: boolean) { cutOnReconnect = twice; offline = false },
    get cuts() { return cuts },
    sent, batches,
  }
}
