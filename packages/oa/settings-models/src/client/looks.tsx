/** The pictures of CLIs and providers, and how a CLI and a model's levels are put into words. @module */
import type { CSSProperties } from 'react'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar, type PaletteName } from '@openatelier/ui-brand/client/palette'
import { OWN_ACCOUNT } from '../rules.ts'
import type { CliKind, CliSettings, ProviderModel, ProviderSettings } from '../types.ts'
import { strengthRuns } from './form.ts'
import type { ShownCli } from './models-model.ts'
import type { Words } from './part-props.ts'
import css from './Models.module.css'

const CLI_COLORS: Readonly<Record<string, PaletteName>> = { deepseek: 'sky', claude: 'apricot', codex: 'paper' }
const COLORS: readonly PaletteName[] = ['sky', 'lime', 'apricot', 'orchid', 'sky-light', 'lime-deep', 'apricot-light', 'graphite']
const MARKS = { small: 20, large: 24 } as const

/** @param cli - a CLI. @returns its color. */
export function cliColor({ icon = '' }: Pick<CliSettings, 'icon'>): PaletteName {
  return CLI_COLORS[icon] ?? 'graphite'
}

/** @param color - a color. @returns the style that gives it to what is drawn below. */
export function colorStyle(color: PaletteName): CSSProperties {
  return { '--models-color': paletteVar(color) } as CSSProperties
}

/** Draw the picture of a CLI. */
export function CliTile({ cli, size = 'large' }: { readonly cli: Pick<CliSettings, 'icon'>; readonly size?: keyof typeof MARKS }) {
  return <span className={css.tile} data-size={size} style={colorStyle(cliColor(cli))}>
    <CliMark cliId={cli.icon} size={MARKS[size]} />
  </span>
}

function nameColor(name: string): PaletteName {
  const sum = Array.from(name, letter => letter.codePointAt(0) ?? 0).reduce((total, code) => total + code, 0)
  return COLORS[sum % COLORS.length] ?? 'graphite'
}

/** Draw the picture of a provider: its CLI's for the one it comes with, a terminal for a command, else its first letter. */
export function ProviderTile({ cli, provider }: { readonly cli: CliSettings; readonly provider: ProviderSettings }) {
  if (provider.isFixed) return <CliTile cli={cli} size="small" />
  if (provider.way === 'command') return <span className={css.tile} data-size="small" style={colorStyle(cliColor(cli))}><Icon name="lucide/terminal" size={MARKS.small} /></span>
  const letter = /[\p{L}\p{N}]/u.exec(provider.name)?.[0].toUpperCase() ?? '?'
  return <span className={css.tile} data-size="small" style={colorStyle(nameColor(provider.name))}>{letter}</span>
}

/** How a CLI does: what its state is called, how much that matters, and what can be done about it. */
export interface Standing {
  readonly word: 'ready' | 'checking' | 'noKey' | 'signedOut' | 'notInstalled' | 'broken'
  readonly tone: 'good' | 'plain' | 'warn' | 'bad'
}

const READY: Standing = { word: 'ready', tone: 'good' }

/** @param cli - a CLI. @returns whether it can be used, as far as that is known. */
export function standingOf({ settings, agent }: ShownCli): Standing {
  const { kind, providers } = settings
  if (kind === 'deepseek') {
    const hasKey = providers.some(({ key, address }) => key.isStored || address.startsWith('http://'))
    return hasKey ? READY : { word: 'noKey', tone: 'warn' }
  }
  if (agent === undefined || agent.availability === 'loading') return { word: 'checking', tone: 'plain' }
  if (agent.availability === 'not-installed') return { word: 'notInstalled', tone: 'warn' }
  if (agent.availability !== 'ready') return { word: 'broken', tone: 'bad' }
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
