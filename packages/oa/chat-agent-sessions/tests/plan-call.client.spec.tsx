// @vitest-environment jsdom
/** The line a plan leaves in the conversation. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PlanCall, type PlanCallProps } from '../src/client/plan/PlanCall.tsx'

const args = { text: (name: string) => name === 'plan' ? '## Search the tree\n\nFilter the data.' : undefined }
const drawn = (props: object) => render(<PlanCall {...{ t: (key: string) => key, ...props } as unknown as PlanCallProps} />)

afterEach(cleanup)

it.each([
  ['waiting', { phase: 'running', block: { args } }],
  ['approved', { phase: 'result', block: { args, kind: 'tool-result', isError: false } }],
  ['refused', { phase: 'result', block: { args, kind: 'tool-result', isError: true } }],
])('says that a plan is %s', (outcome, props) => {
  drawn(props)
  expect(screen.getByText(`planCall.${outcome}`)).toBeTruthy()
})

it('opens to the plan and closes again', () => {
  drawn({ phase: 'result', block: { args, kind: 'tool-result', isError: false } })
  expect(screen.queryByText('Filter the data.')).toBeNull()
  fireEvent.click(screen.getByText('planCall.title'))
  expect(screen.getByText('Filter the data.')).toBeTruthy()
  fireEvent.click(screen.getByText('planCall.title'))
  expect(screen.queryByText('Filter the data.')).toBeNull()
})
