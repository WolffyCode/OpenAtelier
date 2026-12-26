// @vitest-environment jsdom
/** Conversations from a terminal, from the button in an empty conversation to the one that goes on here. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionsPanel, sessionsPanelStore, type SessionsPanelState } from '../src/client/sessions-panel.tsx'
import { TakeOverButton } from '../src/client/take-over.tsx'

afterEach(() => { cleanup() })

const t = (key: string) => key
const found = { agentId: 'claude', supplierId: 'official', key: 'one', title: 'Login times out', cwd: '/work/shop', updatedAt: 0 }

/** The button and the panel as the client shows them, over a catalog that answers as given. */
function shown(answers: {
  readonly importable: () => Promise<unknown>
  readonly takeOver?: () => Promise<unknown>
  readonly canTakeOver?: boolean
}) {
  const open = vi.fn(() => Promise.resolve(true))
  const recent = {
    rows: createSnapshotStore([]), agents: createSnapshotStore([]), open, takeOver: () => Promise.resolve('taken'), ...answers,
  }
  const panel = sessionsPanelStore()
  const useSessionsPanel = <T,>(select: (value: SessionsPanelState) => T): T => select(panel.store.getSnapshot())
  const useCanTakeOver = <T,>(select: (value: boolean) => T): T => select(answers.canTakeOver ?? true)
  const view = () => <>
    <TakeOverButton t={t} open={panel.takeOver} useCanTakeOver={useCanTakeOver} />
    <SessionsPanel t={t} recent={recent as never} close={panel.close} folds={panel.folds} startSession={vi.fn()}
      useSessionsPanel={useSessionsPanel} />
  </>
  const { rerender } = render(view())
  panel.store.subscribe(() => { rerender(view()) })
  return { open }
}

const press = () => { fireEvent.click(screen.getByRole('button', { name: 'takeOver.open' })) }

it('is not offered while no agent can take a conversation over', () => {
  shown({ importable: () => Promise.resolve([]), canTakeOver: false })
  expect(screen.queryByRole('button', { name: 'takeOver.open' })).toBeNull()
})

it('lists what the terminal has and goes on with the one picked', async () => {
  const { open } = shown({ importable: () => Promise.resolve([found]) })
  press()
  fireEvent.click(await screen.findByText('Login times out'))
  await waitFor(() => { expect(open).toHaveBeenCalledWith('taken') })
  await waitFor(() => { expect(screen.queryByRole('region', { name: 'takeOver.title' })).toBeNull() })
})

it('says that there is nothing, and closes on Escape back at the button', async () => {
  shown({ importable: () => Promise.resolve([]) })
  press()
  expect(await screen.findByText('takeOver.none')).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  expect(screen.queryByText('takeOver.none')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'takeOver.open' }))
})

it('stays open and says why one could not be taken over', async () => {
  const { open } = shown({ importable: () => Promise.resolve([found]), takeOver: () => Promise.reject(new Error('It is gone')) })
  press()
  fireEvent.click(await screen.findByText('Login times out'))
  expect((await screen.findByRole('alert')).textContent).toBe('It is gone')
  expect(open).not.toHaveBeenCalled()
})
