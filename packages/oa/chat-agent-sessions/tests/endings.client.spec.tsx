// @vitest-environment jsdom
/** The one thing offered after a turn that failed or was cut off. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId } from '@openatelier/agent-contracts/public'
import { EndingActions, type EndingActionsProps } from '../src/client/endings/EndingActions.tsx'
import { entryOf, hostId } from './support/directory.client.ts'

const session = brandString<SessionId>('s1')
const subagent = brandString<SessionId>('s1/task/subagent:scout')
const agentOf = (id: string): AgentEntry => ({
  hostId, id: brandString<AgentId>(id), label: id, order: 0, availability: 'ready', login: 'authenticated',
  suppliers: [], modes: [], defaults: {}, inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: ['carry-in'],
})
const [own, other] = [agentOf('claude'), agentOf('codex')]
const entry = entryOf(['fork'], { agentId: own.id })

type DrawnProps = Pick<
  EndingActionsProps,
  'sessionId' | 'seq' | 'code' | 'act' | 't' | 'useProjection' | 'useEntries' | 'useAgents' | 'useBlock' | 'useMoves' | 'formerOf'
>

function drawn(
  code: string | undefined,
  {
    agents = [own, other], ending = null as number | null, sessionId = session, isBlocked = false, former = undefined as string | undefined,
    isLeaving = false,
  } = {},
) {
  const act = vi.fn<EndingActionsProps['act']>(() => Promise.resolve())
  const props: DrawnProps = {
    sessionId, seq: 7, code, act, formerOf: () => former, t: key => key,
    useProjection: (key: string) => key === 'conversationContinuation' ? ending : undefined,
    useEntries: select => select(new Map([[session, entry]])),
    useMoves: select => select(new Map(isLeaving ? [[sessionId, { to: { agentId: other.id, supplierId: 'own', modelId: 'm' }, phase: 'chosen' }]] : []) as never),
    useAgents: select => select(agents), useBlock: select => select(isBlocked ? { reason: 'not signed in' } : undefined),
  }
  render(<EndingActions {...props as EndingActionsProps} />)
  return act
}

afterEach(cleanup)

it.each([
  ['timeout', 'again'], ['login-required', 'again'], ['turn-failed', 'again'], ['usage-limit', 'another'], ['context-full', 'compact'],
])('offers what helps after %s', async (code, action) => {
  const act = drawn(code)
  fireEvent.click(screen.getByRole('button', { name: `ending.${action}` }))
  await waitFor(() => { expect(act).toHaveBeenCalledExactlyOnceWith(session, action) })
})

it('offers nothing that would not help: a refused key, another agent where there is none, a subagent that is only looked at, or while nothing can be sent', () => {
  drawn('key-refused')
  drawn('usage-limit', { agents: [own] })
  drawn('turn-failed', { sessionId: subagent })
  drawn('login-required', { isBlocked: true })
  expect(screen.queryByRole('button')).toBeNull()
})

it('takes up a failed turn of DSH itself only where its record says it can be', () => {
  drawn('SERVER')
  expect(screen.queryByRole('button')).toBeNull()
  drawn('SERVER', { ending: 7 })
  expect(screen.getByRole('button', { name: 'ending.again' })).toBeTruthy()
})

it('goes back to the one before where the one that took over has nothing left', async () => {
  const act = drawn('usage-limit', { former: 'Claude' })
  expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['ending.again', 'ending.back'])
  fireEvent.click(screen.getByRole('button', { name: 'ending.back' }))
  await waitFor(() => { expect(act).toHaveBeenCalledExactlyOnceWith(session, 'back') })
  cleanup()
  drawn('usage-limit', { former: 'Claude', isLeaving: true })
  expect(screen.queryByRole('button')).toBeNull()
})
