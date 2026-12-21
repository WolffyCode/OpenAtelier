/** Asks how far back a conversation is to go, and what is taken back with it. */
import { useCallback, useState, type ChangeEvent, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId, SessionEntry } from '@openatelier/agent-contracts/public'
import { scopesOf, type Prompt, type RewindScope, type Rewinding } from '../directory/history.ts'
import { Failure, useAction } from '../extensions/action.tsx'
import css from './History.module.css'

/** Longest beginning of a message shown to tell it by. */
const SHOWN_LENGTH = 60

/** What the plugin gives the dialog. */
export interface RewindDialogInjected {
  readonly hooks: {
    readonly rewinding: HostObservable<Rewinding | undefined>
    readonly prompts: HostObservable<ReadonlyMap<SessionId, readonly Prompt[]>>
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
  }
  readonly rewind: (session: SessionId, to: MessageId, scope: RewindScope) => Promise<void>
  readonly leave: () => void
}

/** Props of the dialog. */
export type RewindDialogProps = InjectFace<RewindDialogInjected> & PropsLocale<'oaAgentSessions'>

function beginningOf({ text }: Prompt, untitled: string): string {
  const line = text.trim().replaceAll(/\s+/gu, ' ')
  if (line === '') return untitled
  return line.length > SHOWN_LENGTH ? `${line.slice(0, SHOWN_LENGTH)}…` : line
}

/**
 * Draw the dialog while the user is choosing.
 * @param props - the conversation, its messages and what goes back.
 * @returns the dialog, or nothing.
 */
export function RewindDialog({ useRewinding, ...props }: RewindDialogProps): ReactNode {
  const rewinding = useRewinding(value => value)
  if (rewinding === undefined) return null
  return <Choice key={`${rewinding.session} ${rewinding.to}`} {...props} {...rewinding} />
}

function Choice({ session, to, usePrompts, useEntries, rewind, leave, t }: Omit<RewindDialogProps, 'useRewinding'> & Rewinding) {
  const prompts = usePrompts(all => all.get(session)) ?? []
  const scopes = scopesOf(useEntries(entries => entries.get(session)))
  const [target, setTarget] = useState(to)
  const [picked, setPicked] = useState<RewindScope>()
  const { run, isBusy, failure } = useAction()
  const scope = picked !== undefined && scopes.includes(picked) ? picked : scopes[0]
  const aim = useCallback((event: ChangeEvent<HTMLSelectElement>) => { setTarget(brandString<MessageId>(event.target.value)) }, [])
  const go = useCallback(() => {
    if (scope !== undefined) run(() => rewind(session, target, scope))
  }, [run, rewind, session, target, scope])
  return <Modal open onClose={leave} title={t('rewind.title')} closeLabel={t('rewind.cancel')} footer={<>
    <Button variant="outline" data-modal-autofocus="" onClick={leave}>{t('rewind.cancel')}</Button>
    <Button variant="primary" disabled={isBusy || scope === undefined} onClick={go}>{t('rewind.go')}</Button>
  </>}>
    <div className={css.dialog} data-oa-rewind="">
      <label className={css.field}>{t('rewind.before')}
        <select value={target} disabled={isBusy} onChange={aim}>
          {prompts.toReversed().map(prompt => <option key={prompt.id} value={prompt.id}>{beginningOf(prompt, t('rewind.image'))}</option>)}
        </select>
      </label>
      {scopes.map(offered => <label key={offered} className={css.scope}>
        <input type="radio" name="scope" checked={offered === scope} disabled={isBusy} onChange={() => { setPicked(offered) }} />
        <span>{t(`rewind.scope.${offered}`)}<span className={css.detail}>{t(`rewind.scope.${offered}.detail`)}</span></span>
      </label>)}
      {scope === undefined && <p className={css.detail}>{t('rewind.notNow')}</p>}
      <Failure text={failure} />
    </div>
  </Modal>
}
