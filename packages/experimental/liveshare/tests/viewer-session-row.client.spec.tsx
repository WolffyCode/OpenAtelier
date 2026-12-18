// @vitest-environment jsdom
/** Viewer-owned lineage markers alongside the shared Session menu. */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/viewer-session-row.tsx'
import { en, NS, zh } from '../src/client/locales.ts'

const SHARED = 'shared' as SessionId
/** The pointer rest every hover bubble waits for. */
const HOVER_REST_MS = 500
const contexts: Context[] = []

afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

/** Mount the viewer's lineage contribution under the sidebar's declared slots. */
async function bench() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: {
    'sidebar.workspaces.session.menu.item': { kind: 'list', scope: 'root' },
    'sidebar.session.row.leading': { kind: 'list', scope: 'root' },
  } } as never, () => null)
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  locale.register(NS, { zh, en })
  await ctx.plugin({ inject: [...inject], apply }).await()
  const entry = slots.entriesOfSlot('sidebar.session.row.leading')[0]!
  const View = entry.component as (props: Record<string, unknown>) => ReactNode
  const marker = (projectionValues?: unknown, sourceTitle?: string) => render(<View
    sessionId={SHARED} t={locale.bind('liveshare')}
    useSessions={(selector: (value: unknown) => unknown) => selector({ byId: {
      [SHARED]: { id: SHARED, projectionValues },
      'fx-source': { id: 'fx-source', title: sourceTitle },
    } })}
  />)
  return { slots, marker }
}

/** Rest the pointer on an anchor long enough for its bubble to show. */
function hover(target: Element): void {
  vi.useFakeTimers()
  fireEvent.pointerEnter(target)
  act(() => { vi.advanceTimersByTime(HOVER_REST_MS) })
}

describe('viewer Session lineage', () => {
  it('contributes no duplicate Session menu actions', async () => {
    const page = await bench()
    expect(page.slots.entriesOfSlot('sidebar.workspaces.session.menu.item')).toEqual([])
  })

  it.each([undefined, {}, { forkLineage: null }, { forkLineage: [] },
    { forkLineage: { origin: 'root' } }, { forkLineage: { origin: 'fork', workspaceReadOnly: false } },
  ])('leaves a non-viewer lineage unmarked (%j)', async (projectionValues) => {
    const page = await bench()
    expect(page.marker(projectionValues).container.textContent).toBe('')
  })

  it.each([undefined, 'missing-source'])('uses the branch label without a known source title (%s)', async (sourceSessionId) => {
    const page = await bench()
    const view = page.marker({ forkLineage: { origin: 'fork', workspaceReadOnly: true, sourceSessionId } })
    hover(view.container.querySelector('span') as HTMLElement)
    expect(view.container.textContent).toContain('分叉会话')
  })

  it('marks a branch with the title its source Session carries', async () => {
    const page = await bench()
    const view = page.marker({ forkLineage: {
      origin: 'fork', workspaceReadOnly: true, sourceSessionId: 'fx-source',
    } }, '上游会话')
    hover(view.container.querySelector('span') as HTMLElement)
    expect(view.container.textContent).toContain('来自「上游会话」的分支')
  })
})
