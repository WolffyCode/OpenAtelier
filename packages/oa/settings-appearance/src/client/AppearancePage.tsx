/** The Appearance page of the settings: what the whole window looks like, and what every component draws text and code by. */
import { useCallback, useState, type ReactNode } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  AppearanceDeviation, AppearanceRuntime, InheritedItem, ThemePreference, ThemeRuntime, ThemeSnapshot,
} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime, TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import { CODE_THEMES, DEFAULT_CODE_LOOK, type CodeThemeId } from '@deepseek-ai/dsh-util-code-language'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import type {} from '@openatelier/settings/client/contract'
import {
  nameInheritedValue, SettingsFailure, SettingsGroup, SettingsLinked, SettingsNumber, SettingsPart, SettingsRow, SettingsSelect,
  SettingsSwitch, SettingsTextButton, useSaving, type Saving, type SettingsRestore, type SettingsSelectOption, type ValueWords,
} from '@openatelier/settings/client/parts'
import css from './AppearancePage.module.css'
import { CodePreview } from './CodePreview.tsx'
import { ANCHORS } from './rows.ts'

/** What the registration hands the page. */
export interface AppearancePageInjected {
  readonly theme: Pick<ThemeRuntime, 'setTheme' | 'setFontSize' | 'setFontFamily' | 'setCodeLook' | 'fontSizeSpecs'>
  readonly appearance: Pick<AppearanceRuntime, 'deviations'>
  /** Go to a page of the settings and a row of it. */
  readonly open: (pageId: string, row?: string) => void
  readonly hooks: {
    readonly appearanceRevision: HostObservable<number>
    readonly link: HostObservable<HostLinkStatus>
  }
}

interface PartProps extends PropsRenderFactories, Pick<AppearancePageInjected, 'theme' | 'appearance' | 'open'> {
  readonly now: ThemeSnapshot
  readonly save: Saving['save']
  readonly words: ValueWords
  readonly t: TranslateNS<'oaAppearance'>
}

/** Components named in the row itself; the rest are in a list. */
const NAMED_DEVIATIONS = 3

function restoreTo(t: PartProps['t'], isDefault: boolean, value: string, run: () => void): SettingsRestore | undefined {
  return isDefault ? undefined : { label: t('restore', { value }), run }
}

type DeviationsProps = Pick<PartProps, 'appearance' | 'open' | 'words' | 't'> & { readonly item: InheritedItem }

function DeviationLink({ deviation, item, open, text }: Pick<DeviationsProps, 'item' | 'open'> & {
  readonly deviation: AppearanceDeviation
  readonly text: string
}): ReactNode {
  const { settingsPage } = deviation
  const goTo = useCallback((): void => { if (settingsPage !== undefined) open(settingsPage, item) }, [settingsPage, open, item])
  return <SettingsTextButton onClick={goTo}>{text}</SettingsTextButton>
}

/** Which components set an item themselves, and to what; each leads to its own row. */
function Deviations({ item, appearance, open, words, t }: DeviationsProps): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const toggle = useCallback((): void => { setOpen(wasOpen => !wasOpen) }, [])
  const pick = useCallback((id: string): void => {
    close()
    const page = appearance.deviations(item).find(deviation => deviation.id === id)?.settingsPage
    if (page !== undefined) open(page, item)
  }, [appearance, item, open, close])
  const deviations = appearance.deviations(item)
  const textOf = ({ label, value }: AppearanceDeviation): string => t('ownBy.one', { name: label, value: nameInheritedValue(item, value, words) })
  const others = deviations.slice(NAMED_DEVIATIONS)
  return <span className={css.deviations}>
    <span>{t('ownBy')}</span>
    {deviations.slice(0, NAMED_DEVIATIONS).map(deviation => (
      <DeviationLink key={deviation.id} deviation={deviation} item={item} open={open} text={textOf(deviation)} />
    ))}
    {others.length > 0 && <Menu open={isOpen} portal autoFocus onClose={close} onSelect={pick}
      items={others.map(deviation => ({ id: deviation.id, label: textOf(deviation) }))}
      anchor={<SettingsTextButton aria-haspopup="menu" aria-expanded={isOpen} onClick={toggle}>
        {t('ownBy.more', { count: others.length })}
      </SettingsTextButton>} />}
  </span>
}

function detailOf(item: InheritedItem, props: Pick<PartProps, 'appearance' | 'open' | 'words' | 't'>): ReactNode {
  if (props.appearance.deviations(item).length === 0) return undefined
  const { appearance, open, words, t } = props
  return <Deviations item={item} appearance={appearance} open={open} words={words} t={t} />
}

const THEME_ICONS = { system: 'lucide/laptop', dark: 'lucide/moon', light: 'lucide/sun' } as const satisfies Record<ThemePreference, string>
const THEME_ORDER = ['system', 'dark', 'light'] as const satisfies readonly ThemePreference[]

function InterfaceRows({ now, theme, save, words, renderFactorySlot, t }: PartProps) {
  const { fontSizes, fontFamilies, preference, allowedPreferences } = now
  const { interface: size } = theme.fontSizeSpecs
  const setTheme = useCallback((id: ThemePreference): void => { save(() => theme.setTheme(id)) }, [save, theme])
  const setSize = useCallback((px: number): void => { save(() => theme.setFontSize('interface', px)) }, [save, theme])
  const setFont = (list: string): void => { save(() => theme.setFontFamily('text', list)) }
  const themes: readonly SettingsSelectOption<ThemePreference>[] = THEME_ORDER.map(id => ({
    value: id, label: t(`theme.${id}`), icon: THEME_ICONS[id], ...allowedPreferences.includes(id) ? {} : { unavailable: t('theme.later') },
  }))
  const isDarkOnly = allowedPreferences.every(id => id === 'dark')
  return <SettingsGroup title={t('interface')} about={t('interface.about')}>
    <SettingsRow name={t('theme')} description={isDarkOnly ? t('theme.about') : undefined} anchor={ANCHORS.theme}>
      <SettingsSelect label={t('theme')} value={preference} options={themes} onPick={setTheme} />
    </SettingsRow>
    {renderFactorySlot('oa.settings.font', {
      name: t('textFont'), description: t('textFont.about'), anchor: ANCHORS.textFont, use: 'text', value: fontFamilies.text, onPick: setFont,
      restore: restoreTo(t, fontFamilies.text === '', words.builtInFont, () => { setFont('') }),
    })}
    <SettingsRow name={t('interfaceSize')} description={t('interfaceSize.about')} anchor={ANCHORS.interfaceSize}
      restore={restoreTo(t, fontSizes.interface === size.default, `${String(size.default)} px`, () => { setSize(size.default) })}>
      <SettingsNumber label={t('interfaceSize')} value={fontSizes.interface} min={size.min} max={size.max} unit="px" onSet={setSize} />
    </SettingsRow>
  </SettingsGroup>
}

function SizeRow({ role, item, name, description, now, theme, save, ...shared }: PartProps & {
  readonly role: 'text' | 'code'
  readonly item: InheritedItem
  readonly name: string
  readonly description?: string
}) {
  const { min, max, default: standard } = theme.fontSizeSpecs[role]
  const value = now.fontSizes[role]
  const set = useCallback((px: number): void => { save(() => theme.setFontSize(role, px)) }, [save, theme, role])
  return <SettingsRow name={name} description={description} detail={detailOf(item, shared)} anchor={item}
    restore={restoreTo(shared.t, value === standard, `${String(standard)} px`, () => { set(standard) })}>
    <SettingsNumber label={name} value={value} min={min} max={max} unit="px" onSet={set} />
  </SettingsRow>
}

function ContentRows(props: PartProps) {
  const { now, theme, save, words, renderFactorySlot, t } = props
  const { fontFamilies, codeLook } = now
  const setFont = (list: string): void => { save(() => theme.setFontFamily('code', list)) }
  const setCodeTheme = useCallback((id: CodeThemeId): void => { save(() => theme.setCodeLook({ theme: id })) }, [save, theme])
  const setLineNumbers = useCallback((lineNumbers: boolean): void => { save(() => theme.setCodeLook({ lineNumbers })) }, [save, theme])
  const setWrap = useCallback((wrap: boolean): void => { save(() => theme.setCodeLook({ wrap })) }, [save, theme])
  const standard = DEFAULT_CODE_LOOK
  const onOff = (isOn: boolean): string => isOn ? words.on : words.off
  return <SettingsGroup title={t('content')} about={t('content.about')}>
    <SizeRow {...props} role="text" item="textFontSize" name={t('textSize')} description={t('textSize.about')} />
    <SettingsRow name={t('codeTheme')} description={t('codeTheme.about')} detail={detailOf('codeTheme', props)} anchor="codeTheme"
      restore={restoreTo(t, codeLook.theme === standard.theme, nameInheritedValue('codeTheme', standard.theme, words),
        () => { setCodeTheme(standard.theme) })}>
      <SettingsSelect label={t('codeTheme')} value={codeLook.theme} options={CODE_THEMES.map(({ id, name }) => ({ value: id, label: name }))}
        onPick={setCodeTheme} />
    </SettingsRow>
    {renderFactorySlot('oa.settings.font', {
      name: t('codeFont'), description: t('codeFont.about'), detail: detailOf('codeFontFamily', props), anchor: 'codeFontFamily', use: 'code',
      value: fontFamilies.code, onPick: setFont, restore: restoreTo(t, fontFamilies.code === '', words.builtInFont, () => { setFont('') }),
    })}
    <SizeRow {...props} role="code" item="codeFontSize" name={t('codeSize')} />
    <SettingsRow name={t('lineNumbers')} description={t('lineNumbers.about')} detail={detailOf('codeLineNumbers', props)} anchor="codeLineNumbers"
      restore={restoreTo(t, codeLook.lineNumbers === standard.lineNumbers, onOff(standard.lineNumbers),
        () => { setLineNumbers(standard.lineNumbers) })}>
      <SettingsSwitch label={t('lineNumbers')} isOn={codeLook.lineNumbers} onChange={setLineNumbers} />
    </SettingsRow>
    <SettingsRow name={t('wrap')} description={t('wrap.about')} detail={detailOf('codeWrap', props)} anchor="codeWrap"
      restore={restoreTo(t, codeLook.wrap === standard.wrap, onOff(standard.wrap), () => { setWrap(standard.wrap) })}>
      <SettingsSwitch label={t('wrap')} isOn={codeLook.wrap} onChange={setWrap} />
    </SettingsRow>
  </SettingsGroup>
}

type PageProps = PropsRuntime<'oa.settings.page'> & PropsRenderFactories & PropsLocale<'oaAppearance'> & InjectFace<AppearancePageInjected>

/**
 * Draw the page.
 * @param props - the theme and appearance services, the current theme and the copy.
 * @returns the page.
 */
export function AppearancePage({ theme, appearance, open, useTheme, useAppearanceRevision, useLink, renderFactorySlot, t }: PageProps) {
  const now = useTheme(snapshot => snapshot)
  // Which components set something themselves is read of this revision.
  useAppearanceRevision(revision => revision)
  const isOffline = useLink(link => link.state !== 'connected')
  const { save, retry } = useSaving()
  const words: ValueWords = { builtInFont: t('builtInFont'), on: t('on'), off: t('off') }
  const props: PartProps = { now, theme, appearance, open, save, words, renderFactorySlot, t }
  return <SettingsLinked isOffline={isOffline} offlineTitle={t('offline')} offlineText={t('offline.about')}>
    <InterfaceRows {...props} />
    <ContentRows {...props} />
    {retry !== undefined && <SettingsFailure text={t('failed')} retryLabel={t('failed.retry')} onRetry={retry} />}
    <SettingsPart title={t('preview')}><CodePreview theme={nameInheritedValue('codeTheme', now.codeLook.theme, words)} t={t} /></SettingsPart>
  </SettingsLinked>
}
