// @vitest-environment jsdom
import { SlotTestRuntime, stubConfigForm, syncedConfig } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyMenus, inject as injectMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RenderFactorySlot } from '@deepseek-ai/dsh-client-ui-slots/client'
import { act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerBarViewProps } from '../src/client/contract/slots.ts'

const VIEW_SLOT = 'conversation.composer.bar.view'
/** Below the default entry's priority 0, so it wins the view cell. */
const REPLACEMENT_PRIORITY = -1

let runtime: SlotTestRuntime | undefined

afterEach(async () => {
  await runtime?.dispose()
  runtime = undefined
})

/** Mount the real conversation feature and render one embedded, Session-less Conversation content through it. */
async function mountContent(ownsWorkspace = false): Promise<{ runtime: SlotTestRuntime; container: HTMLElement }> {
  const mounted = await SlotTestRuntime.create()
  mounted.ctx.provide('uiWorkspace', { openWorkspace: vi.fn(), openSession: vi.fn() } as never)
  mounted.ctx.provide('configForms', {
    developerTools: { enabled: createSnapshotStore(false) }, get: () => stubConfigForm().scope,
  } as never)
  const locale = new LocaleRuntime(mounted.ctx)
  mounted.ctx.provide('locale', locale)
  mounted.slots.installLocale(locale)
  mounted.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await mounted.mount({ inject: [...injectMenus], apply: applyMenus }, syncedConfig({ resolutionTimeoutMs: 1000 }))
  await mounted.mount({ inject: [...inject], apply }, syncedConfig({ busyEnter: 'queue', maxConcurrentFileUploads: 2 }))
  await mounted.root.declare({}, (props: { renderFactorySlot: RenderFactorySlot }) => props.renderFactorySlot(
    'conversation.content',
    { variant: 'embedded', composerOwnsWorkspace: ownsWorkspace, headline: 'Default greeting', phase: 'hero', hero: true, onWorkspaceSelected: async () => {} },
  ))
  const { container } = mounted.renderRoot()
  return { runtime: mounted, container }
}

it('leaves the greeting and workspace row to the embedded composer that owns the workspace', async () => {
  const mounted = await mountContent(true)
  runtime = mounted.runtime
  expect(mounted.container.textContent).not.toContain('Default greeting')
  expect(mounted.container.querySelector('[data-composer-card]')).not.toBeNull()
})

it('draws the composer with the default view, and with a registered replacement while it holds the cell', async () => {
  const mounted = await mountContent()
  runtime = mounted.runtime
  expect(mounted.container.querySelector('[data-composer-card]')).not.toBeNull()
  let dispose = (): void => {}
  await act(async () => {
    dispose = mounted.runtime.slots.register(
      { name: VIEW_SLOT, priority: REPLACEMENT_PRIORITY },
      ({ cardRef }: ComposerBarViewProps) => <div ref={cardRef} data-replacement-view />,
    )
  })
  expect(mounted.container.querySelector('[data-replacement-view]')).not.toBeNull()
  expect(mounted.container.querySelector('[data-composer-card]')).toBeNull()
  await act(async () => { dispose() })
  expect(mounted.container.querySelector('[data-composer-card]')).not.toBeNull()
})

it('falls back to the default view when a replacement view throws', async () => {
  const mounted = await mountContent()
  runtime = mounted.runtime
  const crash = new Error('replacement view crashed')
  const reported: unknown[] = []
  mounted.runtime.slots.onEntryError((key, _entry, error) => { if (key === VIEW_SLOT) reported.push(error) })
  // React logs the caught render error; the spec asserts the report instead.
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  await act(async () => {
    mounted.runtime.slots.register({ name: VIEW_SLOT, priority: REPLACEMENT_PRIORITY }, (): never => { throw crash })
  })
  await mounted.runtime.flush()
  consoleError.mockRestore()
  expect(reported).toContain(crash)
  expect(mounted.container.querySelector('[data-composer-card]')).not.toBeNull()
})
