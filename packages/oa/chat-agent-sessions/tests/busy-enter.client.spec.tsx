// @vitest-environment jsdom
/** What Enter does while a turn runs: three ways over the two DSH keeps. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { WhenBusy } from '@openatelier/agent-contracts/public'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { BusyEnter } from '../src/client/queue/busy-enter.ts'
import { BusyEnterRow, type BusyEnterRowProps } from '../src/client/queue/BusyEnterRow.tsx'
import { formOf, translate } from './support/directory.client.ts'

afterEach(cleanup)

function setup() {
  const composer = formOf<{ busyEnter: 'queue' | 'steer' }>({ busyEnter: 'steer' })
  const own = formOf({ modEnter: false, interrupts: false })
  const busyEnter = new BusyEnter(composer, own)
  onTestFinished(busyEnter.follow())
  return { composer, own, busyEnter }
}

it('keeps the third way beside the two of DSH, and passes through nothing the user did not pick', async () => {
  const { composer, own, busyEnter } = setup()
  const told: string[] = []
  onTestFinished(busyEnter.current.subscribe(() => { told.push(busyEnter.current.getSnapshot()) }))
  await busyEnter.pick('queue')
  await busyEnter.pick('interrupt')
  await busyEnter.pick('queue')
  await busyEnter.pick('steer')
  expect(told.filter((behavior, index) => behavior !== told[index - 1])).toEqual(['queue', 'interrupt', 'queue', 'steer'])
  expect([composer.getSnapshot().value, own.getSnapshot().value]).toEqual([{ busyEnter: 'steer' }, { modEnter: false, interrupts: false }])
})

it('has a queued message take the place of a turn that waits for the user', async () => {
  const { busyEnter } = setup()
  expect(busyEnter.keys(true)).toEqual({ plain: 'steer', accelerated: 'queue' })
  await busyEnter.pick('queue')
  expect([busyEnter.keys(false), busyEnter.keys(true)]).toEqual([
    { plain: 'queue', accelerated: 'interrupt' }, { plain: 'interrupt', accelerated: 'interrupt' },
  ])
  expect(busyEnter.promotion()).toBe('steer')
  await busyEnter.pick('interrupt')
  expect(busyEnter.promotion()).toBe('interrupt')
})

it('uses the preferred busy behavior for the modified send shortcut', async () => {
  const { busyEnter } = setup()
  await busyEnter.requireModifier(true)
  await busyEnter.pick('queue')
  expect(busyEnter.keys(false)).toEqual({ plain: 'queue', accelerated: 'queue', modEnter: true })
  expect(busyEnter.keys(true).plain).toBe('interrupt')
  await busyEnter.requireModifier(false)
  expect(busyEnter.keys(false)).toEqual({ plain: 'queue', accelerated: 'interrupt' })
})

it('lets the user pick one of the three, and says what the other Enter does then', () => {
  const pick = vi.fn()
  const draw = (behavior: WhenBusy) => {
    const props: Pick<BusyEnterRowProps, 'useBusyEnter' | 'pick' | 't' | 'useModEnter' | 'requireModifier'> = {
      useModEnter: select => select(false), requireModifier: vi.fn(), useBusyEnter: select => select(behavior), pick, t: translate }
    render(<BusyEnterRow {...props as BusyEnterRowProps} />)
  }
  draw('steer')
  expect(screen.getByText(translate('busyEnter.about'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Steer|Messages/u }))
  fireEvent.click(screen.getByText(translate('busyEnter.interruptAbout')))
  expect(pick).toHaveBeenLastCalledWith('interrupt')
  cleanup()
  draw('queue')
  expect(screen.getByText(translate('busyEnter.aboutQueue'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: translate('busyEnter.restore') }))
  expect(pick).toHaveBeenLastCalledWith('steer')
})
