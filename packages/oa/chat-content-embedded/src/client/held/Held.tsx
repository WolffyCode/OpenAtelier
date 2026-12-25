/** In place of the composer of a conversation nobody can talk in for now: what is missing, and the way to it. */
import { useCallback, useContext, type ReactNode } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CliStep, ComposerRegistry, DraftHold, StartedHold, Step } from '@openatelier/chat-composer-model'
import { cliColor, CliTile, colorStyle } from '@openatelier/settings-models/client/looks'
import { CliMark } from '@openatelier/ui-brand/client/icons'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { useComposerModel, useSnapshot } from '../composer/ComposerView.tsx'
import { ComposerHostContext, type ComposerHost } from '../composer/host.ts'
import { useWords } from '../composer/locales.ts'
import { PickerPlace } from '../composer/Picker.tsx'
import css from './Held.module.css'

/** What the plugin gives what stands in the composer's place. */
export interface HeldInjected {
  /**
   * Do the step that gets a CLI going.
   * @param step - the step.
   * @param host - the card it is done from.
   */
  readonly take: (step: CliStep, host: ComposerHost | undefined) => void
  /** Open the page a provider is added to a CLI on. */
  readonly addProvider: (cliId: string) => void
  /** Open the page that lists every CLI. */
  readonly showAll: () => void
  /** The user is at work on it from this card, so that is where they go on once it is done. */
  readonly noteAction: (host: ComposerHost) => void
  readonly hooks: { readonly holds: ComposerRegistry['holds'] }
}

/** Props of what stands in the composer's place. */
export type HeldProps = PropsRuntime<'conversation.composer'> & InjectFace<HeldInjected>

/** A longer name leaves no room for itself in a button. */
const LONGEST_NAMED = 16

const MARK_PX = 16

function StripButton({ kind, onPress, children }: {
  readonly kind: 'main' | 'plain' | 'quiet'
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  return <button type="button" className={css.button} data-kind={kind} onClick={onPress}>{children}</button>
}

/** Lets the conversation go on with another provider of its CLI: the picker the composer has, at its providers. */
function MoveOn({ host, kind }: { readonly host: ComposerHost; readonly kind: 'main' | 'quiet' }) {
  const t = useWords()
  const model = useComposerModel(host)
  const snapshot = useSnapshot(model)
  const open = useCallback(() => { model?.toggle('supplier') }, [model])
  if (model === undefined || snapshot === undefined) return null
  return <PickerPlace snapshot={snapshot} model={model}><StripButton kind={kind} onPress={open}>{t('held.move')}</StripButton></PickerPlace>
}

const STARTED_STEPS: Readonly<Record<StartedHold['kind'], Step | undefined>> = {
  'cli-removed': 'add', 'supplier-removed': undefined, 'signed-out': 'signIn', 'key-missing': 'fillKey',
}
const LONG_WORDS = {
  'cli-removed': 'held.removed', 'supplier-removed': 'held.supplierRemoved', 'signed-out': 'held.signedOut', 'key-missing': 'held.keyMissing',
} as const
/** What is left of them in a narrow card, where they are shorter. */
const SHORT_WORDS: Partial<Record<StartedHold['kind'], 'held.removedShort' | 'held.supplierRemovedShort'>> = {
  'cli-removed': 'held.removedShort', 'supplier-removed': 'held.supplierRemovedShort',
}

/** The one line below a conversation that started. */
function HeldStrip({ hold, host, take, addProvider }: Pick<HeldInjected, 'take' | 'addProvider'> & {
  readonly hold: StartedHold
  readonly host: ComposerHost | undefined
}) {
  const t = useWords()
  const { kind, cli, name, supplierId, signIn, canMove } = hold
  const step = STARTED_STEPS[kind]
  const act = useCallback(() => {
    if (step === undefined) addProvider(cli.id)
    else take({ cli, step, ...supplierId === undefined ? {} : { supplierId }, ...signIn === undefined ? {} : { signIn } }, host)
  }, [step, cli, supplierId, signIn, host, take, addProvider])
  const isOver = kind === 'cli-removed'
  const isNamed = cli.label.length <= LONGEST_NAMED
  const actions = {
    'cli-removed': isNamed ? t('held.add', { name: cli.label }) : t('held.addBack'),
    'supplier-removed': t('held.addProvider'), 'signed-out': t('step.signIn'), 'key-missing': t('held.fill'),
  }
  const short = SHORT_WORDS[kind]
  const words = t(name === undefined ? 'held.supplierUnknown' : LONG_WORDS[kind])
  // Of a connection that is gone, another one of the CLI is the whole way on.
  const isMoveAll = kind === 'supplier-removed' && canMove && host !== undefined
  return <div className={css.strip} role="status" data-oa-held={kind} data-over={isOver ? '' : undefined}>
    <span className={css.mark} style={colorStyle(cliColor(cli))}><CliMark cliId={cli.icon} size={MARK_PX} /></span>
    <p title={name}>
      {name !== undefined && <b>{name}</b>}
      <span data-long={short !== undefined && name !== undefined ? '' : undefined}>{words}</span>
      {short !== undefined && name !== undefined && <span data-short="">{t(short)}</span>}
    </p>
    <div className={css.actions}>
      {canMove && host !== undefined && <MoveOn host={host} kind={isMoveAll ? 'main' : 'quiet'} />}
      {!isMoveAll && <StripButton kind={isOver ? 'plain' : 'main'} onPress={act}>{actions[kind]}</StripButton>}
    </div>
  </div>
}

function StepCard({ step, take, host }: { readonly step: CliStep; readonly take: HeldInjected['take']; readonly host: ComposerHost | undefined }) {
  const t = useWords()
  const { cli } = step
  const press = useCallback(() => { take(step, host) }, [take, step, host])
  return <li><button type="button" className={css.card} style={colorStyle(cliColor(cli))} title={cli.label} data-oa-step={step.step} data-cli={cli.id} onClick={press}>
    <span data-wide=""><CliTile cli={cli} size={38} /></span>
    <span data-narrow=""><CliTile cli={cli} size={28} /></span>
    <b>{cli.label}</b><span className={css.step}>{t(`step.${step.step}`)}</span>
  </button></li>
}

const TITLES = {
  'no-cli': ['held.noCli', 'held.noCliAbout'], 'all-off': ['held.allOff', 'held.allOffAbout'], 'steps-left': ['held.stepsLeft', undefined],
} as const

/** A new conversation that nothing can start: the CLIs, each one step away from it. */
function HeldStart({ hold: { kind, steps }, host, take, showAll }: Pick<HeldInjected, 'take' | 'showAll'> & {
  readonly hold: DraftHold
  readonly host: ComposerHost | undefined
}) {
  const t = useWords()
  const [title, about] = TITLES[kind]
  return <div className={css.start} data-oa-held={kind}>
    <h2>{t(title)}</h2>
    {about !== undefined && <p>{t(about)}</p>}
    <ul>{steps.map(step => <StepCard key={step.cli.id} step={step} take={take} host={host} />)}</ul>
    {kind === 'no-cli' && <StripButton kind="plain" onPress={showAll}>{t('held.all')}</StripButton>}
  </div>
}

/**
 * Draw what stands in the composer's place.
 * @param props - the conversation, what keeps it from being talked in, and what can be done about it.
 * @returns a line below a conversation that started, or the whole of a new one.
 */
export function Held({ sessionId, useHolds, take, addProvider, showAll, noteAction }: HeldProps) {
  const host = useContext(ComposerHostContext)
  const hold = useHolds(holds => holds.get(sessionId))
  const note = useCallback(() => { if (host !== undefined) noteAction(host) }, [host, noteAction])
  if (hold === undefined) return null
  const isNew = 'steps' in hold
  return <div className={[V1_TOKENS_CLASS, css.held].join(' ')} data-new={isNew ? '' : undefined} onClick={note}>
    {isNew
      ? <HeldStart hold={hold} host={host} take={take} showAll={showAll} />
      : <HeldStrip hold={hold} host={host} take={take} addProvider={addProvider} />}
  </div>
}
