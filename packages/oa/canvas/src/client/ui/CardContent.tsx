/**
 * What a card shows under its header: the body of its shown tab, a create view, the new-component grid, or why the
 * tab cannot open. The canvas judges two of the five ways a tab cannot open (no type in force, state that does not
 * parse); the kind's `availability` reports the rest (scheme §3.5).
 * @module
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { HostObservable, PropsRenderSlots, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Availability } from '../../contract.ts'
import type { CardId, ComponentRecord } from '../../types.ts'
import type { Placeholder } from '../canvas-model.ts'
import { bodyOccurrence, createOccurrence, startingOccurrence, type BodyOccurrence } from '../occurrences.ts'
import type { CanvasLocaleKey } from '../locales.ts'
import type { StageController } from '../stage.ts'
import { componentSignals } from '../view-signals.ts'
import css from './Canvas.module.css'
import { useObserved } from './use-observed.ts'

const SCROLL_IDLE_MS = 800

function trackScrolling(content: HTMLDivElement | null) {
  if (content === null) return
  const timers = new Map<HTMLElement, number>()
  const onScroll = (event: Event): void => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    window.clearTimeout(timers.get(target))
    target.dataset.oaScrolling = ''
    const timer = window.setTimeout(() => {
      delete target.dataset.oaScrolling
      timers.delete(target)
    }, SCROLL_IDLE_MS)
    timers.set(target, timer)
  }
  content.addEventListener('scroll', onScroll, true)
  return () => {
    content.removeEventListener('scroll', onScroll, true)
    for (const [target, timer] of timers) {
      window.clearTimeout(timer)
      delete target.dataset.oaScrolling
    }
  }
}

/** The slots a card renders into. */
export type CardSlots = PropsRenderSlots<
  'canvas.component.body' | 'canvas.component.create' | 'canvas.component.starting' | 'canvas.component.icon'
>

/** What every part of a card gets. */
export interface CardContext extends CardSlots {
  readonly stage: StageController
  readonly t: Translate<CanvasLocaleKey>
}

const OK: Availability = { kind: 'ok' }
const ALWAYS_OK: HostObservable<Availability> = { getSnapshot: () => OK, subscribe: () => () => {} }

function Message({ children }: { readonly children: ReactNode }) {
  return <div className={css.message} role='status'>{children}</div>
}

function useAvailability(source: HostObservable<Availability> | undefined): Availability {
  return useObserved(source ?? ALWAYS_OK)
}

/** The body of a committed component, mounted once per occurrence and given its own context. */
function MountedBody({ record, implementation, context }: {
  readonly record: ComponentRecord
  readonly implementation: string
  readonly context: CardContext
}) {
  const { stage, renderSlot, t } = context
  const [occurrence, setOccurrence] = useState<BodyOccurrence>()
  const componentId = record.id
  useEffect(() => {
    // The occurrence starts in an effect so its signal aborts exactly when this mount ends.
    const signals = componentSignals(componentId, stage.model, stage.camera, stage.foreground)
    const started = bodyOccurrence(record, stage.model, signals)
    setOccurrence(started)
    return () => { started.dispose() }
    // The occurrence follows the record itself; only a new component starts a new one.
  }, [componentId, stage])
  if (occurrence === undefined) return null
  return renderSlot('canvas.component.body', {}, {
    entryKey: implementation,
    hookContext: occurrence.source,
    fallback: <Message>{t('unavailable.noView')}</Message>,
  })
}

function ArchivedBanner({ restore, t }: { readonly restore: () => Promise<void>; readonly t: Translate<CanvasLocaleKey> }) {
  const [hasFailed, setFailed] = useState(false)
  const onRestore = (): void => {
    setFailed(false)
    restore().catch((error: unknown) => {
      console.error('canvas: unarchiving failed', error)
      setFailed(true)
    })
  }
  return <div className={css.banner}>
    <span>{hasFailed ? t('archived.restoreFailed') : t('archived.label')}</span>
    <button type='button' className={css.button} onClick={onRestore}>{t('archived.restore')}</button>
  </div>
}

/**
 * A committed component: its body, or the reason it cannot open.
 * @param props - the component and the card context.
 * @returns the tab content.
 */
export function ComponentContent({ record, context }: { readonly record: ComponentRecord; readonly context: CardContext }) {
  const { stage, t } = context
  useObserved(stage.registry.revision)
  const type = stage.registry.effective(record.kind)
  const isValid = type?.parse(record.state).ok === true
  // A new state or a new type asks again; `availability` answers undefined for a state that does not parse.
  const availabilitySource = useMemo(
    () => type?.availability({ id: record.id, cardId: record.cardId, hostId: record.hostId }, record.state),
    [type, record],
  )
  const availability = useAvailability(availabilitySource)
  if (type === undefined) return <Message>{t('unavailable.needsPlugin')}</Message>
  if (!isValid) return <Message>{t('unavailable.broken')}</Message>
  switch (availability.kind) {
    case 'missing': return <Message>{t('unavailable.missing')}</Message>
    case 'not-supported-yet':
    case 'needs-plugin': return <Message>{availability.label()}</Message>
    case 'archived':
    case 'ok':
      return <div className={css.body} data-availability={availability.kind}>
        {availability.kind === 'archived' && <ArchivedBanner restore={availability.restore} t={t} />}
        <div ref={trackScrolling} className={css.content}>
          <MountedBody record={record} implementation={type.implementation} context={context} />
        </div>
      </div>
  }
}

/**
 * A placeholder: the kind's create view; while `init` runs, the kind's starting view, or a waiting line.
 * @param props - the placeholder and the card context.
 * @returns the tab content.
 */
export function PlaceholderContent({ placeholder, context }: { readonly placeholder: Placeholder; readonly context: CardContext }) {
  const { stage, renderSlot, t } = context
  const source = useMemo(() => createOccurrence(placeholder, stage.model), [placeholder, stage])
  const startingSource = useMemo(() => startingOccurrence(placeholder, stage.model), [placeholder, stage])
  if (placeholder.hasStartingView) {
    return <div className={css.body}>
      {renderSlot('canvas.component.starting', {}, { entryKey: placeholder.type.implementation, hookContext: startingSource })}
    </div>
  }
  if (placeholder.mode === 'init') return <Message>{t('tab.creating')}</Message>
  return <div className={css.body}>
    {renderSlot('canvas.component.create', {}, { entryKey: placeholder.type.implementation, hookContext: source })}
  </div>
}

/**
 * The new-component grid of an empty card: every kind with `create`, by its order.
 * @param props - the card and the card context.
 * @returns the grid.
 */
export function NewComponentGrid({ cardId, context }: { readonly cardId: CardId; readonly context: CardContext }) {
  const { stage, renderSlot, t } = context
  useObserved(stage.registry.revision)
  const add = (kind: string): void => {
    stage.addTab(cardId, kind)
  }
  return <div className={css.grid}>
    <div className={css.gridTitle}>{t('grid.title')}</div>
    <div className={css.gridItems}>
      {stage.registry.creatable().map(type => <button
        key={type.kind}
        type='button'
        className={css.gridItem}
        data-kind={type.kind}
        onClick={() => { add(type.kind) }}
      >
        <span className={css.icon}>{renderSlot('canvas.component.icon', { size: 20 }, { entryKey: type.implementation })}</span>
        <span>{type.label()}</span>
        {type.create?.description !== undefined && <span className={css.gridDescription}>{type.create.description()}</span>}
      </button>)}
    </div>
  </div>
}
