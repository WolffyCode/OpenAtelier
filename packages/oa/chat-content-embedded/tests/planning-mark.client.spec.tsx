// @vitest-environment jsdom
/** The mark on the toolbar of an agent that plans first. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { AgentSwitch, ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { afterEach, expect, it, vi } from 'vitest'
import { PlanningMark } from '../src/client/composer/PlanningMark.tsx'

afterEach(cleanup)

const planning = (currentValue: boolean): AgentSwitch => (
  { id: 'think', kind: 'own', name: 'Plan first', description: '', category: 'planning', type: 'boolean', currentValue }
)

function show(switches: readonly AgentSwitch[]) {
  const setSwitch = vi.fn()
  const snapshot = { switches, canSetSwitches: true } as Partial<Snapshot> as Snapshot
  render(<PlanningMark snapshot={snapshot} model={{ setSwitch } as Partial<ComposerModel> as ComposerModel} />)
  return setSwitch
}

it('shows only while planning is on, and turns it off', () => {
  const setSwitch = show([planning(true)])
  const mark = screen.getByRole('button')
  expect(mark.textContent).toBe('计划')
  fireEvent.click(mark)
  expect(setSwitch).toHaveBeenCalledExactlyOnceWith('think', false)
})

it('is absent while the agent does not plan', () => {
  show([planning(false)])
  show([])
  expect(screen.queryByRole('button')).toBeNull()
})
