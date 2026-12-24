// @vitest-environment jsdom
/** The line a plan leaves in the conversation. */
import { findInFolded } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { PlanCall, type PlanCallProps } from '../src/client/plan/PlanCall.tsx'

const argsRaw = JSON.stringify({ plan: '## Search the tree\n\nFilter the data.' })
const call = { callId: 'plan', name: 'oa_submitted_plan', args: PartialArguments.fromText(argsRaw), subCalls: [] }

type DrawnProps = Pick<PlanCallProps, 'phase' | 'block' | 't'>
const waiting: DrawnProps = { phase: 'start', block: { ...call, phase: 'start', argsRaw, turn: 1, step: 1, time: 0 }, t: key => key }
const answered = (isError: boolean): DrawnProps => ({
  phase: 'result', t: key => key,
  block: { ...call, kind: 'tool-result', seq: 1, time: 1, call: { name: call.name, argsRaw }, callTime: 0, content: [], isError },
})
const drawn = (props: DrawnProps) => render(<PlanCall {...props as PlanCallProps} />)

afterEach(cleanup)

it.each([
  ['waiting', waiting],
  ['approved', answered(false)],
  ['refused', answered(true)],
])('says that a plan is %s', (outcome, props) => {
  drawn(props)
  expect(screen.getByText(`planCall.${outcome}`)).toBeTruthy()
})

it('opens to the plan and closes again', () => {
  drawn(answered(false))
  expect(screen.queryByText('Filter the data.')).toBeNull()
  fireEvent.click(screen.getByText('planCall.title'))
  expect(screen.getByText('Filter the data.')).toBeTruthy()
  fireEvent.click(screen.getByText('planCall.title'))
  expect(screen.queryByText('Filter the data.')).toBeNull()
})

it('finds folded text and keeps the match mounted when opened', () => {
  const { container } = drawn(answered(false))
  expect(container.textContent).not.toContain('Filter the data')
  act(() => { findInFolded(container, 'Filter the data') })
  const match = container.querySelector('[hidden="until-found"]')!
  expect(match?.textContent).toContain('Filter the data')
  fireEvent(match, new Event('beforematch', { bubbles: true }))
  act(() => { findInFolded(container, '') })
  expect(match.isConnected).toBe(true)
  expect(match.hasAttribute('hidden')).toBe(false)
})
