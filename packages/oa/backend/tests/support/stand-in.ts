/**
 * The backend of a window whose agent is played, loaded as a Host plugin in place of `@openatelier/backend`: the real
 * service and the real way to the window, over a Paseo client that answers what the played agent says. No paseo service
 * starts. How suites use it is told in `composition-window.ts` of the canvas package.
 */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { TypertContribution } from '@deepseek-ai/dsh-typert-registry/types'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type {} from '@openatelier/agent-directory'
import type { KernelStatus } from '@openatelier/backend-contract'
import { createHooks } from '../../src/hooks/index.ts'
import { createAdapters } from '../../src/passthrough/adapters.ts'
import type { OfficialSubscription } from '../../src/passthrough/contract.ts'
import { BackendWire } from '../../src/remote.ts'
import { OaBackend } from '../../src/service.ts'
import { Windows } from '../../src/windows.ts'

/** Methods of Paseo's client by their own names, each with what it answers. */
export type PlayedMethods = Readonly<Record<string, (...args: never[]) => unknown>>

/** What the plugin of a played agent asks for as `oaStandInPaseo`. */
export interface StandInPaseo {
  /**
   * Has the paseo service answer some calls. What nobody answers rejects with the name of the method.
   * @param methods - the methods; one that was answered before is answered anew.
   */
  answer(methods: PlayedMethods): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Answers for the paseo service in a window suite. */
    oaStandInPaseo: StandInPaseo
  }
}

export const name = 'fixtureBackend'
export const inject = ['oaHostSource', 'typert']

/** Written by the build, so it is not there for the compiler. */
const { TYPERT } = await import(new URL('../../lib/typert.host.js', import.meta.url).href) as { TYPERT: TypertContribution }

/** Opens, and tells of nothing. */
function quiet(): OfficialSubscription<{ subscriptionId: string }> {
  return {
    subscribe(observer) {
      observer.snapshot({ subscriptionId: randomUUID() })
      return () => {}
    },
    release: () => Promise.resolve(),
  }
}

async function* online(signal: AbortSignal): AsyncGenerator<KernelStatus, void, undefined> {
  yield { state: 'online', version: 'fixture' }
  await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
}

/** @param ctx - the Host's context for this plugin. */
export function apply(ctx: Context): void {
  const answers = new Map<string, PlayedMethods[string]>([['observeEvents', quiet]])
  const client = new Proxy({}, {
    get: (_client, method: string) => answers.get(method)
      ?? (() => { throw new Error(`Nobody in this suite answers ${method} for the paseo service`) }),
  }) as DaemonClient
  const ended = new AbortController().signal
  const backend = new OaBackend(ctx, {
    hostId: ctx.oaHostSource.local().id,
    kernel: { connect: () => Promise.resolve({ client, ended }), restart: () => Promise.resolve(), observe: online },
    hooks: createHooks({ eachMs: 2_000, togetherMs: 5_000 }),
    adapters: createAdapters(() => Promise.resolve(false)),
    windows: new Windows(),
    backlogLimit: 10_000,
    tellFailed: (plugins) => { ctx.logger.warn('A message went without what these plugins add', plugins) },
  })
  new BackendWire(ctx, backend)
  // The product's Host finds this beside the package, which has no row in the window of a suite that plays the agent.
  ctx.typert.register(TYPERT)
  ctx.provide('oaStandInPaseo', {
    answer(methods) {
      for (const [method, answer] of Object.entries(methods)) answers.set(method, answer)
    },
  })
}
