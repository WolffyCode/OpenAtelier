import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AppearanceScope, Button, useValueSource } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComponentLook } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasSessions } from './sessions.ts'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { ConversationTarget, ChatKind } from '../contract.ts'
import { FindBar, type FindSeams } from './find-bar.tsx'
import css from './FindBar.module.css'
import { CHAT_CONTENT_SLOT, type ChatContentInfo, type ChatContentProvider, type UseChatContentInfo } from './service.ts'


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
  switching: CanvasSessions['switching']
  providers: HostObservable<readonly ChatContentProvider[]>
  timeout: () => number
  registerFind: (component: ComponentId, find: () => void) => () => void
  readHistory: FindSeams['readHistory']
  hooks: { look: HostObservable<ComponentLook> }
}

type BodyProps = PropsRuntime<'canvas.component.body'> & PropsRenderSlots<'oa.chat.content'> & InjectFace<ContentProps>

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
export function ChatBody(
  { useComponentInfo, useLook, renderSlot, providers, switching, timeout, registerFind, readHistory, t }: BodyProps,
) {
  const { component, actions } = useComponentInfo<ChatKind>()
  const look = useLook(value => value)
  // Keep typing in the source draft while the optimistic target can still be rolled back.
  const pendingSource = useSyncExternalStore(listener => switching.subscribe(listener), () => switching.getSnapshot().get(component.id))
  const target = pendingSource ?? component.state.target
  const host = component.hostId
  const source = useValueSource<ChatContentInfo>({
    target, host, component, focus: actions,
    replaceTarget: next => actions.setState({ target: next }),
  })
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const registered = useSyncExternalStore(providers.subscribe, providers.getSnapshot)
  const takeFind = useCallback((find: () => void) => registerFind(component.id, find), [registerFind, component.id])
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
  if (verdict?.kind === 'ready') {
    return (
      <AppearanceScope look={look} className={css.body}>
        {renderSlot(CHAT_CONTENT_SLOT, {}, { entryKey: verdict.id, hookContext: source })}
        <FindBar key={claimKey} target={target} registerFind={takeFind} readHistory={readHistory} t={t} />
      </AppearanceScope>
    )
  }
  if (verdict?.kind === 'conflict') return <div role="alert">{t('conflict')}</div>
  if (verdict?.kind === 'unsupported') return <div>{t('unsupported')}</div>
  return <div role="status">{t('loading')}
    {verdict?.kind === 'retry' && <Button variant="outline" onClick={restart}>{t('retry')}</Button>}
  </div>
}
