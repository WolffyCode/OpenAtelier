/** How a CLI and a model's levels are put into words, and what can be done with a whole CLI. @module */
import { useCallback } from 'react'
import { OWN_ACCOUNT } from '../rules.ts'
import type { CliKind, CliSettings, ProviderModel, ProviderSettings } from '../types.ts'
import { strengthRuns } from './form.ts'
import type { ModelsModel, ShownCli } from './models-model.ts'
import type { Words } from './part-props.ts'
import css from './Models.module.css'

/** Draw what can be done with a whole CLI: no longer offering it, and removing it. */
export function CliActions({ cli: { id, name, standing }, model, t, isOnItsPage = false }: {
  readonly cli: CliSettings
  readonly model: ModelsModel
  readonly t: Words
  readonly isOnItsPage?: boolean
}) {
  const isOff = standing === 'off'
  const turn = useCallback((): void => { model.turnCli(id, isOff) }, [model, id, isOff])
  const remove = useCallback((): void => { void model.askRemoveCli(id, isOnItsPage) }, [model, id, isOnItsPage])
  return <div className={css.actions}>
    <button type="button" data-on={isOff ? '' : undefined} aria-label={t(isOff ? 'cli.on.one' : 'cli.off.one', { name })} title={t(isOff ? 'cli.on.about' : 'cli.off.about')}
      onClick={turn}>{t(isOff ? 'cli.on' : 'cli.off')}</button>
    <button type="button" data-remove="" aria-label={t('remove.one', { name })} onClick={remove}>{t('remove')}</button>
  </div>
}

/** How a CLI does: what its state is called, how much that matters, and what can be done about it. */
export interface Standing {
  readonly word: 'off' | 'ready' | 'checking' | 'noOrganization' | 'noKey' | 'signedOut' | 'notInstalled' | 'broken'
  readonly tone: 'good' | 'plain' | 'warn' | 'bad'
}

const READY: Standing = { word: 'ready', tone: 'good' }

/** @param cli - a CLI. @returns whether it can be used, as far as that is known. */
export function standingOf({ settings, agent }: ShownCli): Standing {
  const { kind, providers, standing } = settings
  if (standing === 'off') return { word: 'off', tone: 'plain' }
  if (kind === 'deepseek') {
    const hasKey = providers.some(({ key, address }) => key.isStored || address.startsWith('http://'))
    return hasKey ? READY : { word: 'noKey', tone: 'warn' }
  }
  if (agent === undefined || agent.availability === 'loading') return { word: 'checking', tone: 'plain' }
  if (agent.availability === 'not-installed') return { word: 'notInstalled', tone: 'warn' }
  if (agent.availability !== 'ready') return { word: 'broken', tone: 'bad' }
  if (providers.length === 0) return { word: 'noOrganization', tone: 'warn' }
  // Its own sign-in matters only to who uses it: the other providers run on their keys.
  const usesOwn = providers.length === 1 || providers.some(({ id, isOn }) => id === OWN_ACCOUNT && isOn)
  return agent.login === 'signed-out' && usesOwn ? { word: 'signedOut', tone: 'warn' } : READY
}

/** Draw the state of a CLI. */
export function StandingLine({ cli, t }: { readonly cli: ShownCli; readonly t: Words }) {
  const { word, tone } = standingOf(cli)
  return <p className={css.standing} data-tone={tone}><i data-state={word} aria-hidden="true" />{t(`standing.${word}`)}</p>
}

/** Draw the levels of a model in as few words as tell them all; the one a new conversation starts with stands out. */
export function Strengths({ kind, model }: { readonly kind: CliKind; readonly model: Pick<ProviderModel, 'strengths' | 'defaultStrength'> }) {
  const { strengths, defaultStrength } = model
  const runs = strengthRuns(kind, strengths)
  const isShown = defaultStrength === undefined || runs.some(run => run.includes(defaultStrength))
  const word = (strength: string) => <i key={strength} data-default={strength === defaultStrength ? '' : undefined}>{strength}</i>
  return <span className={css.strengths}>
    {runs.map(([first = '', last], index) => <span key={first}>{index > 0 && ', '}{word(first)}{last !== undefined && <> → {word(last)}</>}</span>)}
    {!isShown && <> · {word(defaultStrength)}</>}
  </span>
}

/** @param provider - a provider. @param t - the copy. @returns what it is called. */
export function nameOf({ way, name }: Pick<ProviderSettings, 'way' | 'name'>, t: Words): string {
  return way === 'own' ? t('own.name') : name
}
