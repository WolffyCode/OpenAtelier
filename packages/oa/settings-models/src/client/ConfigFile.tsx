/** The settings file at the foot of a provider's page: the same as the fields above it, and whatever they have no place for. @module */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useCodeTheme } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SettingsHeading, SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CliKind } from '../types.ts'
import { CodeEditor } from './code-editor.ts'
import { type FileNotice, type FileProblem, fileOf, noticesOf } from './config-file.ts'
import type { ProviderForm } from './form.ts'
import type { ModelsModel } from './models-model.ts'
import type { Words } from './part-props.ts'
import css from './Models.module.css'

/** What each file is called, and the user's own one it leaves alone. */
const FILES: Readonly<Record<CliKind, { readonly name: string; readonly language: 'json' | 'toml'; readonly own?: string }>> = {
  claude: { name: 'settings.json', language: 'json', own: '~/.claude/settings.json' },
  codex: { name: 'config.toml', language: 'toml', own: '~/.codex/config.toml' },
  deepseek: { name: 'provider.json', language: 'json' },
}
const SHOWN_NOTICES = 3

function problemWords({ why, name = '', choices = '' }: FileProblem, kind: CliKind, t: Words): string {
  if (why === 'secret') return t(`file.why.secret.${kind}`, { name })
  return t(`file.why.${why}`, { name, choices })
}

/** One setting of no effect, its name drawn as code. */
function NoticeLine({ notice: { line, name, why }, t }: { readonly notice: FileNotice; readonly t: Words }) {
  const [before, after] = t(`file.idle.${why}`, { line, name: '\n' }).split('\n')
  return <li>{before}<code>{name}</code>{after}</li>
}

/**
 * Draw the settings file of a provider.
 * @param props - the provider filled in, the model and the copy.
 * @returns the part of the page.
 */
export function ConfigFile({ form, model, t }: { readonly form: ProviderForm; readonly model: ModelsModel; readonly t: Words }) {
  const { kind, file, issues } = form
  const { name, language, own } = FILES[kind]
  const { theme } = useCodeTheme()
  const editor = useRef<CodeEditor | null>(null)
  const frame = useRef<HTMLElement | null>(null)
  const text = file?.text ?? fileOf(form, { window: t('file.window'), key: t('file.key') })
  const problem = file?.problem
  const label = t('file.label', { name })
  const latest = useRef({ text, language, label, theme })
  latest.current = { text, language, label, theme }
  const mount = useCallback((node: HTMLDivElement | null): void => {
    editor.current?.destroy()
    editor.current = node === null ? null : new CodeEditor(node, { ...latest.current, onChange: (typed) => { model.editFile(typed) } })
  }, [model])
  const notices = useMemo(() => problem === undefined ? noticesOf(form, text) : [], [form, text, problem])
  const idleLines = notices.map(({ line }) => line).join(' ')
  useEffect(() => {
    const idle = idleLines === '' ? [] : idleLines.split(' ').map(Number)
    editor.current?.show(text, { bad: problem?.line, idle }, theme)
  }, [text, problem?.line, idleLines, theme])
  const isRefused = issues.some(({ field }) => field === 'file')
  useEffect(() => {
    if (isRefused) frame.current?.scrollIntoView({ block: 'nearest' })
  }, [isRefused])
  const reset = useCallback((): void => {
    model.resetFile()
    editor.current?.focus()
  }, [model])
  const format = useCallback((): void => {
    model.formatFile()
    editor.current?.focus()
  }, [model])
  const { way } = form.draft
  const isOrganization = way === 'organization'
  const about = t(way === 'address' ? 'file.about.address' : 'file.about.own')
  const apart = own === undefined ? about : <>{about}{t('file.apart')} <code className={css.path}>{own}</code></>
  return <>
    <SettingsHeading title={t('file')} note={isOrganization ? t('file.about.organization') : apart} isNoteUnder />
    <section ref={frame} className={css.file} data-bad={problem === undefined ? undefined : ''}>
      <header>
        <span>{name}</span>
        <SettingsTextButton isQuiet disabled={problem !== undefined} title={problem === undefined ? undefined : t('file.format.not')} onClick={format}>
          {t('file.format')}
        </SettingsTextButton>
      </header>
      <div ref={mount} className={css.code} />
      {problem !== undefined && <footer data-tone="bad">
        <Icon name="lucide/triangle-alert" size={15} />
        <p role="alert">{t('file.problem', { line: problem.line, why: problemWords(problem, kind, t) })}</p>
        <SettingsTextButton onClick={reset}>{t('file.reset')}</SettingsTextButton>
      </footer>}
      {notices.length > 0 && <footer data-tone="warn">
        <Icon name="lucide/triangle-alert" size={15} />
        <ul>
          {notices.slice(0, SHOWN_NOTICES).map(notice => <NoticeLine key={`${String(notice.line)} ${notice.name}`} notice={notice} t={t} />)}
          {notices.length > SHOWN_NOTICES && <li>{t('file.idle.more', { count: notices.length - SHOWN_NOTICES })}</li>}
        </ul>
      </footer>}
    </section>
  </>
}
