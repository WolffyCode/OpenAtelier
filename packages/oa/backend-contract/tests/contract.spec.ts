import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import { DaemonClientCore } from '@getpaseo/client/internal/daemon-client-core'
import { describe, expect, expectTypeOf, it } from 'vitest'
import * as contract from '@openatelier/backend-contract'
import type {
  AgentMessageReceipt, AgentPermissionResponse, AgentQueueItem, AgentTimelineItem, BackendError, BackendRow,
  CreateAgentRequestOptions, FetchAgentTimelinePayload, PaseoMethod, ProviderOverride, SendMessageOptions, SwitchAgentProviderOptions,
} from '@openatelier/backend-contract'

const sources = resolve(import.meta.dirname, '../src')

describe('what reaches the browser', () => {
  it('is the mask and the table', () => {
    expect(Object.keys(contract).sort()).toEqual(['MASKED_ENV', 'backendRows'])
  })

  it('never runs a Paseo package', () => {
    for (const file of readdirSync(sources)) {
      const text = readFileSync(resolve(sources, file), 'utf8')
      const statements = text.match(/^(?:import|export)\b[^'"]*from '@getpaseo\/[^']+'/gmu) ?? []
      const runtime = statements.filter(statement => !/^(?:import|export) type\b/u.test(statement))
      expect(runtime, file).toEqual([])
    }
  })
})

describe('Paseo types', () => {
  it('are those of the official client', () => {
    expectTypeOf<Parameters<DaemonClient['createAgent']>[0]>().toEqualTypeOf<CreateAgentRequestOptions>()
    expectTypeOf<Parameters<DaemonClient['sendAgentMessage']>[2]>().toEqualTypeOf<SendMessageOptions | undefined>()
    expectTypeOf<ReturnType<DaemonClient['sendAgentMessage']>>().resolves.toEqualTypeOf<AgentMessageReceipt>()
    expectTypeOf<Parameters<DaemonClient['switchAgentProvider']>[1]>().toEqualTypeOf<SwitchAgentProviderOptions>()
    expectTypeOf<Parameters<DaemonClient['respondToPermissionAndWait']>[2]>().toEqualTypeOf<AgentPermissionResponse>()
    expectTypeOf<ReturnType<DaemonClient['fetchAgentTimeline']>>().resolves.toEqualTypeOf<FetchAgentTimelinePayload>()
  })

  it('resolve to fields, not to any', () => {
    expectTypeOf<AgentTimelineItem['type']>().toExtend<string>()
    expectTypeOf<AgentTimelineItem['type']>().not.toBeAny()
    expectTypeOf<AgentQueueItem>().not.toBeAny()
    expectTypeOf<ProviderOverride['env']>().toEqualTypeOf<Record<string, string> | undefined>()
  })
})

describe('the interface table', () => {
  it('names each method once', () => {
    const rows = Object.values<BackendRow>(contract.backendRows)
    const carried = rows.flatMap(row => row.kind === 'adapt' ? [] : [row.method])
    expect(new Set(carried).size).toBe(carried.length)
  })

  it('names methods that the client really has', () => {
    const methods = Object.values<BackendRow>(contract.backendRows).flatMap(row => row.kind === 'adapt' ? row.methods : [row.method])
    expect(methods.filter(method => !(method in DaemonClientCore.prototype))).toEqual([])
  })

  it('names methods the client has', () => {
    expectTypeOf<'sendAgentMessage' | 'observeTimeline'>().toExtend<PaseoMethod>()
    expectTypeOf<'isConnected' | 'sendAgentMassage'>().not.toExtend<PaseoMethod>()
  })

  it('takes a function of our own only with a reason', () => {
    expectTypeOf<{ kind: 'pass'; method: 'cancelAgent' }>().toExtend<BackendRow>()
    expectTypeOf<{ kind: 'adapt'; methods: ['getDaemonConfig']; reasons: ['secret'] }>().toExtend<BackendRow>()
    expectTypeOf<{ kind: 'adapt'; methods: ['getDaemonConfig']; reasons: [] }>().not.toExtend<BackendRow>()
  })
})

it('an error carries the codes of both sides', () => {
  expectTypeOf<'oa/hook-failed' | 'DAEMON_CONNECTION_LOST'>().toExtend<BackendError['code']>()
  expectTypeOf<BackendError['outcome']>().toEqualTypeOf<'unknown' | undefined>()
})
