// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createSidebarRightController, type SidebarRightOpenRequest } from '../src/client/service.ts'
import { SidebarRightTabRegistry } from '../src/client/tab-registry.ts'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    'test-summary': { text: string }
  }
}

const first = brandString<SessionId>('first')
const second = brandString<SessionId>('second')
const address = 'dsh-resource://file/session/second/report.txt'
const content = { text: 'summary' }

function setup() {
  const ctx = new Context()
  const tabs = new SidebarRightTabRegistry(ctx)
  const pin = vi.fn()
  const { controller } = createSidebarRightController(tabs, pin, {
    autoFullscreen: () => false,
    openWithFocus: (_session, run) => { run() },
    closeWithFocus: (_session, _pane, run) => { run() },
  })
  onTestFinished(async () => {
    controller.tabDomain.dispose()
    await ctx.fiber.dispose()
  })
  const requests: SidebarRightOpenRequest[] = []
  const available = createSnapshotStore(false)
  const handler = {
    canOpen: (kind: string) => {
      expect(kind).toBe('browser')
      return available
    },
    open: (request: SidebarRightOpenRequest) => { requests.push(request) },
  }
  return { controller, tabs, requests, handler, available, pin }
}

it('hands off all opens before requiring a surface, claiming resources or looking for a session store', () => {
  const { controller, handler, requests, pin } = setup()
  const release = controller.registerOpenHandler(handler)
  const supplied = { origin: second, trigger: 'auto' } as const
  controller.openResource(address, { origin: first })
  controller.openContent('test-summary', content, { key: 'summary', origin: first })
  controller.openTab('guide')
  controller.openResourceIn(first, address, supplied)
  controller.openTabIn(first, 'guide', supplied)
  expect(requests).toEqual([
    { entry: 'resource', address, origin: first, trigger: 'user', options: { origin: first } },
    { entry: 'content', kind: 'test-summary', content, origin: first, trigger: 'user', options: { key: 'summary', origin: first } },
    { entry: 'tab', kind: 'guide', origin: undefined, trigger: 'user', options: {} },
    { entry: 'resource', address, origin: first, trigger: 'auto', options: supplied },
    { entry: 'tab', kind: 'guide', origin: first, trigger: 'auto', options: supplied },
  ])
  expect(controller.tabsIn(first)).toEqual([])
  expect(pin).not.toHaveBeenCalled()
  release()
  expect(() => { controller.openTab('guide') }).toThrow('no session surface')
  expect(() => { controller.openResource(address) }).toThrow('no session surface')
  expect(() => { controller.openContent('test-summary', content) }).toThrow('no session surface')
  controller.openResourceIn(first, address)
  controller.openTabIn(first, 'guide')
  expect(requests).toHaveLength(5)
})

it('switches a live availability subscription between the registry and the exclusive owner', () => {
  const { controller, tabs, available, handler } = setup()
  const source = controller.canOpen('browser')
  const seen = [source.getSnapshot()]
  const stop = source.subscribe(() => { seen.push(source.getSnapshot()) })
  const removeTab = tabs.register({ kind: 'browser', id: 'test-browser', priority: 'builtin', title: () => 'Browser' })
  const release = controller.registerOpenHandler(handler)
  expect(() => controller.registerOpenHandler(handler)).toThrow('already registered')
  removeTab()
  available.set(true)
  release()
  available.set(false)
  const next = controller.registerOpenHandler(handler)
  release()
  available.set(true)
  stop()
  next()
  expect(seen).toEqual([false, true, false, true, false, false, true])
  expect(source.getSnapshot()).toBe(false)
})

it('hands a pointed resource link to the owner that shows where it opens, and does nothing without one', () => {
  const { controller, handler, requests } = setup()
  controller.pointResource(address, { origin: first })
  const withoutPoint = controller.registerOpenHandler(handler)
  controller.pointResource(address, { origin: first })
  withoutPoint()
  const points: unknown[] = []
  const release = controller.registerOpenHandler({ ...handler, point: (request) => { points.push(request) } })
  controller.pointResource(address, { origin: first })
  controller.pointResource(undefined, { origin: first })
  controller.pointResource(undefined)
  release()
  controller.pointResource(address, { origin: first })
  expect(points).toEqual([
    { origin: first, address },
    { origin: first, address: undefined },
    { origin: undefined, address: undefined },
  ])
  expect(requests).toEqual([])
})
