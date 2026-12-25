// @vitest-environment jsdom
/** The way to sign in, offered where a turn failed for want of it. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId, HostId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { afterEach, expect, it, vi } from 'vitest'
import { SignInAction, type SignInActionProps } from '../src/client/sign-in.tsx'

afterEach(cleanup)

const session = brandString<SessionId>('s1')
const hostId = brandString<HostId>('host')
const [agentId, own, relay] = [brandString<AgentId>('agent'), brandString<SupplierId>('official'), brandString<SupplierId>('relay')]
const supplier = { label: '', official: true, status: 'ready' as const, models: [] }
const agent: AgentEntry = {
  hostId, id: agentId, label: 'Agent', order: 0, availability: 'ready', login: 'unknown', modes: [], defaults: {},
  inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: [],
  suppliers: [{ ...supplier, id: own, signIn: 'agent login' }, { ...supplier, id: relay, official: false }],
}

type DrawnProps = Pick<SignInActionProps, 'sessionId' | 'seq' | 'code' | 'useEntries' | 'useAgents' | 'useBlock' | 'canOffer' | 'offer' | 't'>

function drawn(code: string, supplierId = own, canOffer = true, isBlocked = false, login: AgentEntry['login'] = 'unknown') {
  const entry: SessionEntry = {
    ref: { hostId, id: brandString<OaSessionId>('one') }, agentId, supplierId, title: '', cwd: '/work', updatedAt: 1, archived: false,
    unread: false, reachable: true, status: 'idle', recovery: 'ready', actions: [],
  }
  const offer = vi.fn()
  const props: DrawnProps = {
    sessionId: session, seq: 1, code, offer, canOffer: () => canOffer, t: key => key,
    useEntries: select => select(new Map([[session, entry]])), useAgents: select => select([{ ...agent, login }]),
    useBlock: select => select(isBlocked ? { reason: 'not signed in' } : undefined),
  }
  render(<SignInAction {...props as SignInActionProps} />)
  return offer
}

it('hands the line of the account the conversation runs on to a terminal', () => {
  const offer = drawn('login-required')
  fireEvent.click(screen.getByRole('button', { name: 'signIn' }))
  expect(offer).toHaveBeenCalledExactlyOnceWith(session, 'agent login')
})

it('is absent for a refused key, where the line is not known, where no prompt can hold it, where the composer\'s place says it, and once somebody signed in', () => {
  drawn('key-refused')
  drawn('login-required', relay)
  drawn('login-required', own, false)
  drawn('login-required', own, true, true)
  drawn('login-required', own, true, false, 'authenticated')
  expect(screen.queryByRole('button')).toBeNull()
})
