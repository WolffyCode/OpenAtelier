import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Button, useValueSource } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, PropsLocale, PropsRenderSlots, PropsRuntime, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComponentCreateInfo, ConversationTarget } from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import {
  CHAT_CONTENT_SLOT, type ChatContentInfo, type ChatContentProvider, type ChatKind, type UseChatContentInfo,
} from '../contract.ts'

import { RecentSessions, type recentSessions } from './recent.tsx'

type Copy = PropsLocale<'oaChat'>

export const contentHook: SlotHookFactory<'oa.chat.content', UseChatContentInfo> = (_standard, source) => {
  return function useChatContentInfo() {
    // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
    return useSyncExternalStore(source.subscribe, source.getSnapshot)
  }
}

type Verdict =
  | { kind: 'ready'; id: string }
  | { kind: 'retry' | 'conflict' | 'unsupported' }

interface ContentProps extends Copy {
  providers: HostObservable<readonly ChatContentProvider[]>
  timeout: () => number
}

type BodyProps = PropsRuntime<'canvas.component.body'> & PropsRenderSlots<'oa.chat.content'> & ContentProps

/**
 * The provider that claimed a conversation, per list of registered providers. A tab moved to another card (its card
 * merged into another, the tab dragged out) mounts its body again in the new card; asking the providers again showed
 * 「正在加载」 for a moment, and a key typed then found no input (owner 2026-12-17: a merge loses no key). A changed
 * provider list asks again.
 */
const claimedBy = new WeakMap<readonly ChatContentProvider[], Map<string, string>>()

function claimKeyOf(target: unknown, host: string | undefined): string {
  return JSON.stringify([host ?? null, target])
}

/** The one provider claiming a conversation when every provider can say so at once; otherwise they must be asked. */
function claimedNow(registered: readonly ChatContentProvider[], target: ConversationTarget, host: HostId | undefined): string | undefined {
  const answers = registered.map(provider => provider.claimNow?.(target, host))
  if (answers.some(answer => answer === undefined)) return undefined
  const claimants = registered.filter((_provider, index) => answers[index] === 'mine')
  return claimants.length === 1 ? claimants[0]?.id : undefined
}

function rememberClaim(registered: readonly ChatContentProvider[], key: string, providerId: string): void {
  const claims = claimedBy.get(registered) ?? new Map<string, string>()
  claims.set(key, providerId)
  claimedBy.set(registered, claims)
}

/** One effect owns one round. A late response cannot publish after timeout, retry or unmount. */
export function ChatBody({ useComponentInfo, renderSlot, providers, timeout, t }: BodyProps) {
  const { component, actions } = useComponentInfo<ChatKind>()
  const target = component.state.target
  const host = component.hostId
  const source = useValueSource<ChatContentInfo>({
    target, host, component, focus: actions,
    replaceTarget: (next) => { actions.setState({ target: next }) },
  })
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const registered = useSyncExternalStore(providers.subscribe, providers.getSnapshot)
  const [retry, setRetry] = useState(0)
  const restart = useCallback(() => { setRetry(value => value + 1) }, [])
  const round = useMemo(() => ({ registered, target, host, signal: component.signal, retry }),
    [registered, target, host, component.signal, retry])
  const [result, setResult] = useState<{ round: typeof round; verdict: Verdict }>()
  const claimKey = claimKeyOf(target, host)
  const knownProvider = claimedBy.get(registered)?.get(claimKey) ?? claimedNow(registered, target, host)
  useEffect(() => {
    if (knownProvider !== undefined) return undefined
    const controller = new AbortController()
    const signal = AbortSignal.any([round.signal, controller.signal])
    if (signal.aborted) return
    const finish = (verdict: Verdict) => {
      if (signal.aborted) return
      clearTimeout(timer)
      setResult({ round, verdict })
    }
    const timer = setTimeout(() => {
      finish({ kind: 'retry' })
      controller.abort()
    }, timeout())
    const answers = round.registered.map(async (provider) => {
      const claim = await provider.resolve(round.target, round.host, signal)
      return claim === 'mine' ? provider.id : undefined
    })
    void Promise.all(answers).then((ids) => {
      if (signal.aborted) return
      const claims = ids.filter(id => id !== undefined)
      if (claims.length > 1) {
        console.error('Conflicting conversation providers', claims)
        finish({ kind: 'conflict' })
      } else if (claims[0] !== undefined) {
        rememberClaim(round.registered, claimKey, claims[0])
        finish({ kind: 'ready', id: claims[0] })
      } else {
        finish({ kind: 'unsupported' })
      }
    }, (error: unknown) => {
      if (signal.aborted) return
      console.error('Cannot resolve conversation content', error)
      finish({ kind: 'retry' })
      controller.abort()
    })
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [round, timeout, claimKey, knownProvider])

  const knownVerdict: Verdict | undefined = knownProvider === undefined ? undefined : { kind: 'ready', id: knownProvider }
  const verdict = result?.round === round ? result.verdict : knownVerdict
  if (verdict?.kind === 'ready') return renderSlot(CHAT_CONTENT_SLOT, {}, { entryKey: verdict.id, hookContext: source })
  if (verdict?.kind === 'conflict') return <div role="alert">{t('conflict')}</div>
  if (verdict?.kind === 'unsupported') return <div>{t('unsupported')}</div>
  return <div role="status">{t('loading')}
    {verdict?.kind === 'retry' && <Button variant="outline" onClick={restart}>{t('retry')}</Button>}
  </div>
}

interface CreationProps extends Copy {
  recent: ReturnType<typeof recentSessions>
  choose: (info: ComponentCreateInfo<ChatKind>) => Promise<void>
}

export function CreateChat({ useComponentCreate, choose, recent, t }: PropsRuntime<'canvas.component.create'> & CreationProps) {
  const info = useComponentCreate<ChatKind>()
  const [browsing, setBrowsing] = useState(false)
  const browse = useCallback(() => { setBrowsing(true) }, [])
  const back = useCallback(() => { setBrowsing(false) }, [])
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const create = useCallback(async () => {
    setBusy(true)
    setFailure(undefined)
    try {
      await choose(info)
    } catch (error) {
      if (info.context.signal.aborted) return
      setFailure(error instanceof Error ? error.message : String(error))
      setBusy(false)
    }
  }, [choose, info])
  const start = useCallback(() => { void create() }, [create])
  const cancel = useCallback(() => { info.cancel() }, [info])
  if (browsing) return <RecentSessions recent={recent} creation={info} close={back} t={t} />
  return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 8, height: '100%' }}>
    <Button variant="primary" disabled={busy} onClick={start}>{t('newSession')}</Button>
    <Button variant="outline" disabled={busy} onClick={browse}>{t('recent')}</Button>
    <Button onClick={cancel}>{t('cancel')}</Button>
    {failure && <div role="alert">{failure}</div>}
  </div>
}
