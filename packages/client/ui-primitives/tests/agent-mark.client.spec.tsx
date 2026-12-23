// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { AgentMark, provideAgentMark, type AgentMarkProps } from '../src/client/AgentMark.tsx'

afterEach(cleanup)

const Star = ({ sessionId, size }: AgentMarkProps) => <i data-star={`${sessionId} ${String(size)}`} />
const Whale = () => <i data-whale="" />

it('draws the agent of the conversation as the last provider does, and the agents icon without one', () => {
  const { container } = render(<AgentMark sessionId="s1" size={14} />)
  expect(container.querySelector('svg')?.getAttribute('width')).toBe('14')
  let releaseStar = () => {}
  let releaseWhale = () => {}
  act(() => { releaseStar = provideAgentMark(Star) })
  expect(container.innerHTML).toBe('<i data-star="s1 14"></i>')
  act(() => { releaseWhale = provideAgentMark(Whale) })
  expect(container.querySelector('[data-whale]')).not.toBeNull()
  act(() => { releaseStar(); releaseStar() })
  expect(container.querySelector('[data-whale]')).not.toBeNull()
  act(() => { releaseWhale() })
  expect(container.querySelector('svg')).not.toBeNull()
})
