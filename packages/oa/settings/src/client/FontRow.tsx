/** A row that picks a font: a list of names in their own letters, with a field that finds one or takes any name written. */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf, HostObservable, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import {
  commonFonts, fontNames, isFontListMissing, localFontName, type FontUse, type InstalledFonts, type InstalledFontsView,
} from './fonts.ts'
import { SettingsRow, type SettingsRowProps } from './rows.tsx'
import css from './SettingsParts.module.css'

/** What a font row shows and does. */
export interface SettingsFontRowProps extends Pick<SettingsRowProps, 'name' | 'description' | 'detail' | 'restore' | 'anchor' | 'isInherited'> {
  /** What the font is for; only fonts with letters of one width are listed for code. */
  readonly use: FontUse
  /** A CSS font list; empty for the built-in font. */
  readonly value: string
  /** Take a font list; empty for the built-in font. */
  readonly onPick: (value: string) => void
  /** The first choice, for a value that comes from elsewhere until one is picked. */
  readonly follow?: { readonly label: string; readonly isPicked: boolean; readonly run: () => void }
}

/** What the settings hand every font row. */
export interface FontInjected {
  readonly fonts: Pick<InstalledFonts, 'look' | 'ask'>
  readonly hooks: { readonly installedFonts: HostObservable<InstalledFontsView> }
}

/** The built-in font. */
const fallbackOf = (use: FontUse): string => `var(--dsh-font-family-${use}-default)`

const FOLLOW = 'follow'
const BUILT_IN = 'built-in'
const WRITTEN = 'written'
const ALLOW = 'allow'
const FAMILY = 'family:'

function FontName({ family, use }: { readonly family: string; readonly use: FontUse }): ReactNode {
  const localName = localFontName(family)
  return <span style={{ fontFamily: `"${family}", ${fallbackOf(use)}` }}>
    {localName === undefined ? family : `${family}　${localName}`}
  </span>
}

function matches(family: string, wanted: string): boolean {
  return `${family} ${localFontName(family) ?? ''}`.toLowerCase().includes(wanted.toLowerCase())
}

interface ListInput extends Pick<SettingsFontRowProps, 'use' | 'value'> {
  readonly follow: SettingsFontRowProps['follow']
  readonly wanted: string
  readonly installed: InstalledFontsView
  readonly t: TranslateNS<'oaSettings'>
}

/** What stands under the families when they are not listed. */
function accessEntries(access: InstalledFontsView['access'], t: ListInput['t']): readonly MenuEntry[] {
  if (access === 'asked') {
    return [{ type: 'hint', id: 'access', text: t('font.asked') }, { id: ALLOW, label: t('font.allow') }]
  }
  if (access === 'read') return [{ type: 'hint', id: 'access', text: t('font.reading') }]
  if (access === 'refused') return [{ type: 'hint', id: 'access', text: t('font.refused') }]
  if (access === 'impossible') return [{ type: 'hint', id: 'access', text: t('font.impossible') }]
  return []
}

function fontEntries({ use, value, follow, wanted, installed, t }: ListInput): readonly MenuEntry[] {
  const [first] = fontNames(value)
  const isFollowing = follow?.isPicked === true
  const entryOf = (family: string): MenuEntry => ({
    id: `${FAMILY}${family}`, label: <FontName family={family} use={use} />, checked: !isFollowing && family === first,
  })
  const common = commonFonts(use).filter(family => matches(family, wanted))
  const others = installed.families[use].filter(family => !common.includes(family) && matches(family, wanted))
  const isListed = [...common, ...others].some(family => family.toLowerCase() === wanted.toLowerCase())
  const installedTitle = t(use === 'code' ? 'font.installedMono' : 'font.installed')
  const followed: readonly MenuEntry[] = follow === undefined ? [] : [
    { id: FOLLOW, label: follow.label, checked: isFollowing }, { type: 'separator', id: 'after-follow' },
  ]
  const builtIn: MenuEntry = {
    id: BUILT_IN, label: <span style={{ fontFamily: fallbackOf(use) }}>{t('font.builtIn')}</span>, checked: !isFollowing && value === '',
  }
  const heads: readonly MenuEntry[] = wanted === '' ? [...followed, builtIn] : []
  return [
    ...heads,
    ...common.length === 0 ? [] : [{ type: 'label', id: 'common', text: t('font.common') } as const, ...common.map(entryOf)],
    ...others.length === 0 ? [] : [
      { type: 'label', id: 'installed', text: installedTitle } as const, ...others.map(entryOf),
    ],
    ...wanted === '' ? accessEntries(installed.access, t) : [],
    ...wanted === '' || isListed ? [] : [
      { id: WRITTEN, label: t('font.use', { name: wanted }) }, { type: 'hint', id: 'several', text: t('font.several') } as const,
    ],
  ]
}

/**
 * Draw a font row.
 * @param props - the row, the font, the fonts of this computer and the copy.
 * @returns the row.
 */
export function FontRow({ use, value, onPick, follow, description, detail, fonts, useInstalledFonts, t, ...row }: FactoryComponentPropsOf<'oa.settings.font'>) {
  const installed = useInstalledFonts(view => view)
  const [isOpen, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const close = useCallback((): void => {
    setOpen(false)
    setTyped('')
  }, [])
  const open = (): void => {
    setOpen(!isOpen)
    if (!isOpen) void fonts.look()
  }
  const wanted = typed.trim()
  const pick = useCallback((id: string): void => {
    if (id === ALLOW) {
      void fonts.ask()
      return
    }
    close()
    if (id === FOLLOW) follow?.run()
    if (id === BUILT_IN) onPick('')
    if (id === WRITTEN) onPick(wanted)
    if (id.startsWith(FAMILY)) onPick(id.slice(FAMILY.length))
  }, [close, follow, onPick, fonts, wanted])
  const isMissing = useMemo(() => isFontListMissing(value), [value])
  const shown = fontNames(value).join(', ') || t('font.builtIn')
  const field = <button type="button" className={css.select} aria-label={`${row.name}: ${shown}`} aria-haspopup="menu" aria-expanded={isOpen}
    onClick={open}>
    <span style={{ fontFamily: value === '' ? undefined : `${value}, ${fallbackOf(use)}` }}>{shown}</span>
    <Icon name="lucide/chevron-down" size={14} />
  </button>
  const missing = isMissing ? <span className={css.amiss}>{t('font.missing')}</span> : undefined
  // The sentence of a value from elsewhere has the way back in it, and stays.
  const words = follow === undefined ? { description: missing ?? description, detail } : { description, detail: missing ?? detail }
  return <SettingsRow {...row} {...words}>
    <Menu open={isOpen} portal align="end" anchor={field} className={css.selectAnchor} listClassName={`${css.menu} ${css.fonts}`}
      items={isOpen ? fontEntries({ use, value, follow, wanted, installed, t }) : []} onSelect={pick} onClose={close}
      search={{ label: t('font.find'), value: typed, onChange: setTyped }} />
  </SettingsRow>
}
