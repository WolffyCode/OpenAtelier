// @vitest-environment jsdom
/** What the right Sidebar puts around the shared document preview. */
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { SidebarPreview, type SidebarPreviewProps } from '../src/client/SidebarPreview.tsx'
import type { DocumentPreviewInput } from '../src/client/TextPreview.tsx'
import { FILE, harness, ROOT, SESSION, TAB_ID } from './fixtures.client.ts'

function draw(options: { sessionId?: SessionId; isBrowsable?: boolean; openMenu?: () => void } = {}) {
  const { sessionId = SESSION, isBrowsable = true, openMenu = vi.fn() } = options
  const { useTabInfo } = harness().props()
  let input: DocumentPreviewInput | undefined
  let tabId: TabId | undefined
  function Preview(props: DocumentPreviewInput) {
    input = props
    tabId = props.useTabInfo().tab.id
    return <p data-path {...props.sidebar?.pathTrigger('/host/project/a.md', 3)} />
  }
  const props = {
    useTabInfo, sessionId,
    useSessions: (select: (sessions: unknown) => unknown) => select({
      byId: { [SESSION]: { id: SESSION, cwd: ROOT } }, projectionsBySession: {},
    }),
    useContextMenu: contextMenuHook(openMenu),
    useDirectoryPreviews: (select: (isRegistered: boolean) => unknown) => select(isBrowsable),
    renderFactorySlot: (_name: string, factoryInput: DocumentPreviewInput) => <Preview {...factoryInput} />,
  } as SidebarPreviewProps
  const view = render(<SidebarPreview {...props} />)
  return { view, useTabInfo, input: () => input!, tabId: () => tabId }
}

it('names a tab apart from the same tab id of another Session, while the navigator keeps the Sidebar\'s own', () => {
  const first = draw()
  const second = draw({ sessionId: 's-2' as SessionId })
  expect(first.tabId()).toBe(`s-1/${TAB_ID}`)
  expect(second.tabId()).toBe(`s-2/${TAB_ID}`)
  expect(first.input().sidebar?.useTabInfo).toBe(first.useTabInfo)
})

it('opens the path menu with the Session, the pane and the requested line', () => {
  const openMenu = vi.fn()
  const { view } = draw({ openMenu })
  view.container.querySelector('[data-path]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 33, clientY: 44 }))
  expect(openMenu).toHaveBeenCalledWith(
    { kind: 'file', value: { sessionId: SESSION, path: '/host/project/a.md', line: 3, paneId: 'pane-1' } }, { x: 33, y: 44 })
})

it('hands a directory over only to a registered files page of the same Session', () => {
  expect(draw().input().sidebar?.canReveal(FILE)).toBe(true)
  expect(draw({ isBrowsable: false }).input().sidebar?.canReveal(FILE)).toBe(false)
  expect(draw().input().sidebar?.canReveal({ ...FILE, sessionId: 's-2' as SessionId })).toBe(false)
})
