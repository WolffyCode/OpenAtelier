/** The card of what a component takes from the appearance settings, on the page of that component. */
import { useCallback, type ReactNode } from 'react'
import type { AppearanceRuntime, InheritedItem, InheritedReading, InheritedValues } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { FactoryComponentPropsOf, HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CODE_THEMES, type CodeThemeId } from '@deepseek-ai/dsh-util-code-language'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '../contract.ts'
import {
  SettingsFailure, SettingsGroup, SettingsLinked, SettingsNumber, SettingsRow, SettingsSelect, SettingsSwitch, SettingsTextButton,
  type SettingsRestore,
} from './parts.tsx'
import { useSaving, type Saving } from './saving.ts'
import { nameInheritedValue } from './value-text.ts'

/** What the settings hand the card. */
export interface InheritedInjected {
  readonly appearance: Pick<AppearanceRuntime, 'read' | 'set' | 'follow'>
  /** Go to a row of a page. */
  readonly open: (pageId: string, anchor: string) => void
  /** The accepted sizes of the items that are numbers. */
  readonly ranges: Readonly<Record<'textFontSize' | 'codeFontSize', { readonly min: number; readonly max: number }>>
  readonly hooks: {
    readonly appearanceRevision: HostObservable<number>
    readonly link: HostObservable<HostLinkStatus>
  }
}

type CardProps = FactoryComponentPropsOf<'oa.settings.inherited'>
type RowProps = Pick<CardProps, 'id' | 'appearance' | 'open' | 'ranges' | 'renderFactorySlot' | 't'> & {
  readonly item: InheritedItem
  readonly name: string
  readonly save: Saving['save']
}

/** Stands in a sentence for the link to the appearance page, whose place differs between languages. */
const LINK_MARK = '\u0000'

/** The choice of taking the public theme. */
const FOLLOW = 'follow'

function InheritedRow({ id, item, name, appearance, open, ranges, renderFactorySlot, save, t }: RowProps) {
  const follow = useCallback((): void => { save(() => appearance.follow(id, item)) }, [save, appearance, id, item])
  const goToPublic = useCallback((): void => { open(SETTINGS_PAGES.appearance, item) }, [open, item])
  const set = useCallback((value: InheritedValues[InheritedItem]): void => {
    save(() => appearance.set(id, item, value))
  }, [save, appearance, id, item])
  const pickTheme = useCallback((picked: CodeThemeId | typeof FOLLOW): void => {
    if (picked === FOLLOW) follow()
    else set(picked)
  }, [follow, set])
  const words = { builtInFont: t('font.builtIn'), on: t('value.on'), off: t('value.off') }
  const reading: InheritedReading = appearance.read(id, item)
  const { isOwn } = reading
  const publicText = nameInheritedValue(item, reading.publicValue, words)
  const [before, after] = t(isOwn ? 'inherited.own' : 'inherited.follows', { page: LINK_MARK, value: publicText }).split(LINK_MARK)
  const description = <>
    {before}<SettingsTextButton isQuiet title={t('inherited.goTo')} onClick={goToPublic}>{t('page.appearance')}</SettingsTextButton>{after}
    {isOwn && <SettingsTextButton onClick={follow}>{t('inherited.follow')}</SettingsTextButton>}
  </>
  const restore: SettingsRestore | undefined = isOwn ? { label: t('inherited.follow'), run: follow, isInMenuOnly: true } : undefined
  const row = { name, description, restore, anchor: item, isInherited: !isOwn }
  const followLabel = t('inherited.follows', { page: t('page.appearance'), value: publicText })
  const draw = (control: ReactNode) => <SettingsRow {...row}>{control}</SettingsRow>
  switch (item) {
    case 'codeFontFamily':
      return renderFactorySlot('oa.settings.font', {
        ...row, use: 'code', value: appearance.read(id, item).value, follow: { label: followLabel, isPicked: !isOwn, run: follow },
        onPick: set,
      })
    case 'codeTheme': {
      const { value } = appearance.read(id, item)
      const themes = CODE_THEMES.map((theme, index) => ({ value: theme.id, label: theme.name, startsGroup: index === 0 }))
      return draw(<SettingsSelect label={name} value={isOwn ? value : FOLLOW} options={[{ value: FOLLOW, label: followLabel }, ...themes]}
        shownLabel={nameInheritedValue(item, value, words)} onPick={pickTheme} />)
    }
    case 'textFontSize':
    case 'codeFontSize':
      return draw(<SettingsNumber label={name} value={appearance.read(id, item).value} {...ranges[item]} unit="px" onSet={set} />)
    case 'codeLineNumbers':
    case 'codeWrap':
      return draw(<SettingsSwitch label={name} isOn={appearance.read(id, item).value} onChange={set} />)
  }
}

/**
 * Draw the card.
 * @param props - the component, its rows, the appearance settings and the copy.
 * @returns the card, with what was not saved under it.
 */
export function InheritedRows({ id, rows, useAppearanceRevision, useLink, t, ...shared }: CardProps) {
  // The readings below are of this revision.
  useAppearanceRevision(revision => revision)
  const isOffline = useLink(link => link.state !== 'connected')
  const { save, retry } = useSaving()
  return <SettingsLinked isOffline={isOffline} offlineTitle={t('offline')} offlineText={t('offline.about')}>
    <SettingsGroup title={t('inherited.title')} about={t('inherited.about')}>
      {rows.map(({ item, name }) => <InheritedRow key={item} {...shared} id={id} item={item} name={name} save={save} t={t} />)}
    </SettingsGroup>
    {retry !== undefined && <SettingsFailure text={t('failed')} retryLabel={t('failed.retry')} onRetry={retry} />}
  </SettingsLinked>
}
