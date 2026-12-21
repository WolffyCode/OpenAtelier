/**
 * The settings' page of the file trees (目录树规格 3.10): what every tab shows until the user chooses otherwise there,
 * what no tree lists or searches, and which files are listed under others.
 */
import { useCallback, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { normalizeRulePath } from '@deepseek-ai/dsh-api-workspace-files/excluded-paths'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { DEFAULT_VIEW, type FilesView } from '../../contract.ts'
import { DEFAULT_SETTINGS, type TreeSettings } from '../kept.ts'
import type { FilesLocaleKey } from '../locales.ts'
import type { FilesTranslate } from '../menu.ts'
import type { NestingRule } from '../nesting.ts'
import { changedView } from '../state.ts'
import css from './FilesSettings.module.css'

/** What the registration hands the page. */
export interface FilesSettingsInjected {
  readonly hooks: { readonly settings: HostObservable<TreeSettings> }
  readonly change: (change: Partial<TreeSettings>) => void
}

type Props = PropsRuntime<'settings.section'> & PropsLocale<'oaFiles'> & InjectFace<FilesSettingsInjected>

/** The choices of a view that are on or off, in the order they are shown. */
const TOGGLES = [
  ['isIgnoredShown', 'menu.showIgnored', 'settings.showIgnored'],
  ['isGitShown', 'menu.showGit', 'settings.showGit'],
  ['isCompact', 'menu.compact', 'settings.compact'],
  ['isNested', 'menu.nested', 'settings.nested'],
] as const satisfies readonly (readonly [keyof FilesView, FilesLocaleKey, FilesLocaleKey])[]

const REMOVE_PX = 12

function ToggleRow({ title, note, isOn, onChange }: {
  readonly title: string
  readonly note: string
  readonly isOn: boolean
  readonly onChange: (isOn: boolean) => void
}): ReactNode {
  return (
    <div className={css.row}>
      <div><b>{title}</b><small>{note}</small></div>
      <Switch checked={isOn} label={title} onChange={onChange} />
    </div>
  )
}

/** One of {@link TOGGLES}. */
function ViewRow({ toggle: [key, title, note], view, setView, t }: {
  readonly toggle: (typeof TOGGLES)[number]
  readonly view: FilesView
  readonly setView: (change: Partial<FilesView>) => void
  readonly t: FilesTranslate
}): ReactNode {
  const onChange = useCallback((isOn: boolean): void => { setView({ [key]: isOn }) }, [setView, key])
  return <ToggleRow title={t(title)} note={t(note)} isOn={view[key]} onChange={onChange} />
}

/** Take a text on Enter, and begin again. @param add - takes it; `false` leaves it in the field to be put right. */
function useAdding(add: (text: string) => boolean) {
  const [text, setText] = useState('')
  const [isRefused, setRefused] = useState(false)
  const onKeyDown = (event: KeyboardEvent): void => {
    const value = text.trim()
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || value === '') return
    event.preventDefault()
    const isTaken = add(value)
    setRefused(!isTaken)
    if (isTaken) setText('')
  }
  const onChange = (event: { readonly target: { readonly value: string } }): void => {
    setText(event.target.value)
    setRefused(false)
  }
  return { isRefused, field: { value: text, onChange, onKeyDown } }
}

/** A file's name is taken as it is typed: a `*` in it has a meaning. */
function asTyped(name: string): string {
  return name
}

/** A rule as the trees' own list of them takes it, which knows no pattern. */
function asRule(text: string): string | undefined {
  const result = normalizeRulePath(text)
  return result.kind === 'ok' ? result.path : undefined
}

/** Names as pieces to be taken away, and a field for another. */
function Names({ names, placeholder, read = asTyped, onChange, t }: {
  readonly names: readonly string[]
  readonly placeholder: string
  /** What a typed text stands for; undefined for one that can be no rule. */
  readonly read?: (text: string) => string | undefined
  readonly onChange: (names: readonly string[]) => void
  readonly t: FilesTranslate
}): ReactNode {
  const hint = useId()
  const { field, isRefused } = useAdding((text) => {
    const name = read(text)
    if (name === undefined) return false
    if (!names.includes(name)) onChange([...names, name])
    return true
  })
  return (
    <div className={css.names}>
      {names.map(name => (
        <span key={name}>{name}
          <button type="button" aria-label={t('settings.remove', { name })} title={t('settings.remove', { name })}
            onClick={() => { onChange(names.filter(each => each !== name)) }}>
            <Icon name="lucide/x" size={REMOVE_PX} />
          </button>
        </span>
      ))}
      <input {...field} placeholder={placeholder} aria-label={placeholder} spellCheck={false}
        aria-invalid={isRefused || undefined} aria-describedby={isRefused ? hint : undefined} />
      {isRefused && <small id={hint} role="alert">{t('settings.badRule')}</small>}
    </div>
  )
}

/** One file and what is listed under it. */
function RuleRow({ rule: { file, under }, nesting, change, t }: {
  readonly rule: NestingRule
  readonly nesting: readonly NestingRule[]
  readonly change: FilesSettingsInjected['change']
  readonly t: FilesTranslate
}): ReactNode {
  const setUnder = useCallback((names: readonly string[]): void => {
    change({ nesting: nesting.map(rule => rule.file === file ? { file, under: names } : rule) })
  }, [change, nesting, file])
  return (
    <div className={css.rule}>
      <span>{file}
        <button type="button" aria-label={t('settings.remove', { name: file })} title={t('settings.remove', { name: file })}
          onClick={() => { change({ nesting: nesting.filter(rule => rule.file !== file) }) }}><Icon name="lucide/x" size={REMOVE_PX} /></button>
      </span>
      <Names names={under} placeholder={t('settings.addUnder')} onChange={setUnder} t={t} />
    </div>
  )
}

/**
 * The settings' section, for the one page the application draws.
 * @param props - the choices, what changes them, and the dictionary.
 * @returns the page.
 */
export function FilesSettings({ useSettings, change, t }: Props): ReactNode {
  return <SettingsPage settings={useSettings(value => value)} change={change} t={t} />
}

/**
 * Draw the page.
 * @param props - the choices, what changes them, and the dictionary.
 * @returns the page.
 */
export function SettingsPage({ settings, change, t }: {
  readonly settings: TreeSettings
  readonly change: FilesSettingsInjected['change']
  readonly t: FilesTranslate
}): ReactNode {
  const view = useMemo((): FilesView => ({ ...DEFAULT_VIEW, ...settings.view }), [settings.view])
  const heading = useId()
  const setView = useCallback((chosen: Partial<FilesView>): void => {
    change({ view: changedView({ ...view, ...chosen }, DEFAULT_VIEW) })
  }, [change, view])
  const setShowingHidden = useCallback((isShowingHidden: boolean): void => { change({ isShowingHidden }) }, [change])
  const setExcluded = useCallback((names: readonly string[]): void => { change({ excluded: names }) }, [change])
  const { field } = useAdding((file) => {
    if (!settings.nesting.some(rule => rule.file === file)) change({ nesting: [...settings.nesting, { file, under: [] }] })
    return true
  })
  const { excluded, nesting } = DEFAULT_SETTINGS
  const isChanged = JSON.stringify([settings.excluded, settings.nesting]) !== JSON.stringify([excluded, nesting])
  return (
    <div className={css.page} data-oa-files-settings>
      <h2>{t('settings.title')}</h2>
      <section aria-labelledby={`${heading}-shown`}>
        <h3 id={`${heading}-shown`}>{t('settings.shown')}</h3>
        <p>{t('settings.shownNote')}</p>
        <div className={css.card}>
          <ToggleRow title={t('menu.showHidden')} note={t('settings.showHidden')} isOn={settings.isShowingHidden}
            onChange={setShowingHidden} />
          {TOGGLES.map(toggle => <ViewRow key={toggle[0]} toggle={toggle} view={view} setView={setView} t={t} />)}
        </div>
      </section>
      <section aria-labelledby={`${heading}-rules`}>
        <h3 id={`${heading}-rules`}>{t('settings.rules')}</h3>
        <p>{t('settings.rulesNote')}</p>
        <div className={css.card}>
          <Names names={settings.excluded} placeholder={t('settings.addRule')} read={asRule} onChange={setExcluded} t={t} />
        </div>
      </section>
      <section aria-labelledby={`${heading}-nesting`}>
        <h3 id={`${heading}-nesting`}>{t('settings.nesting')}</h3>
        <p>{t('settings.nestingNote')}</p>
        <div className={css.card}>
          {settings.nesting.map(rule => <RuleRow key={rule.file} rule={rule} nesting={settings.nesting} change={change} t={t} />)}
          <div className={css.rule}><input {...field} placeholder={t('settings.addFile')} aria-label={t('settings.addFile')} spellCheck={false} /></div>
        </div>
      </section>
      {isChanged && (
        <button type="button" className={css.restore}
          onClick={() => { change({ excluded, nesting }) }}>{t('settings.restore')}</button>
      )}
    </div>
  )
}
