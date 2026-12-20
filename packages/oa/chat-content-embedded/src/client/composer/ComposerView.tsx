/** The composer of a canvas conversation card: the 'conversation.composer.bar.view' entry. */
import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { InputBarView, type ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerModel, Snapshot } from '@openatelier/chat-composer-model'
import { ComposerHostContext, type ComposerHost } from './host.ts'
import css from './Composer.module.css'

/**
 * Draw the card's composer where an embedded card shows the conversation, and DSH's default view everywhere else:
 * the entry is global, so an occurrence without a card's {@link ComposerHostContext} keeps DSH's own look.
 * @param props - the bar's values, handlers and element references.
 * @returns the composer.
 */
export function ComposerView(props: ComposerBarViewProps): ReactNode {
  const host = useContext(ComposerHostContext)
  if (host === undefined || props.occurrence !== 'embedded') return <InputBarView {...props} />
  return <CardComposer host={host} bar={props} />
}

/**
 * Hold this card's composer model while the view is mounted: one per Session binding and surface instance, released
 * with the view (the registry keeps what the binding shares).
 * @param host - the card's composer share.
 * @returns the model, absent until the first commit has opened it.
 */
function useComposerModel(host: ComposerHost): ComposerModel | undefined {
  const [model, setModel] = useState<ComposerModel>()
  useEffect(() => {
    const opened = host.composers.open(host.binding, host.instance)
    setModel(opened)
    return () => {
      setModel(undefined)
      opened.dispose()
    }
  }, [host.composers, host.binding, host.instance])
  return model
}

/**
 * Follow a model's snapshot.
 * @param model - the composer model, or nothing while it opens.
 * @returns the current snapshot.
 */
function useSnapshot(model: ComposerModel | undefined): Snapshot | undefined {
  const subscribe = useCallback((listener: () => void) => model?.subscribe(listener) ?? (() => {}), [model])
  const read = useCallback(() => model?.getSnapshot(), [model])
  return useSyncExternalStore(subscribe, read)
}

function CardComposer({ host, bar }: { readonly host: ComposerHost; readonly bar: ComposerBarViewProps }): ReactNode {
  const model = useComposerModel(host)
  const snapshot = useSnapshot(model)
  return (
    <div
      className={css.composer}
      data-oa-composer=""
      data-oa-composer-instance={host.instance}
      data-oa-composer-ready={snapshot?.readiness}
    >
      <InputBarView {...bar} />
    </div>
  )
}
