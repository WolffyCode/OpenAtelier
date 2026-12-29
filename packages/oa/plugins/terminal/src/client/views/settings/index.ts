import { solarizedDark, terminalDefaults, terminalFontSize, terminalHistory, type TerminalSettings } from '@openatelier/contracts-backend'
import { element, installStyle, settingNumber, settingRow, settingSelect, settingsStyle, settingSwitch } from '@openatelier/frontend-ui-base'
import { applicationColors } from '../colors.ts'
import { mountPreview } from './preview.ts'
import { terminalSettingsStyle } from './styles.ts'

interface SettingsHost {
  settings: Readonly<TerminalSettings>
  /** Installed fixed-width families, in the order offered. */
  fonts: readonly string[]
  defaultShell: string
  shells: readonly string[]
  /** Receives every setting after each change. */
  save(settings: TerminalSettings): void
}

/** A saved choice that is no longer installed stays selected, and can be left for another. */
function choices(installed: readonly string[], saved: string | null) {
  const names = saved === null || installed.includes(saved) ? installed : [...installed, saved]
  return names.map(value => ({ value, label: value }))
}

/**
 * @param root - Content region supplied by the settings host.
 * @param host - Current values, available fonts and shells, and commands owned by the caller.
 * @returns Cleanup for the preview, controls and stylesheet.
 */
export function mountTerminalSettings(root: HTMLElement, host: SettingsHost) {
  const removeStyle = installStyle(settingsStyle + terminalSettingsStyle)
  const appearance = element('section', 'oa-setting-group')
  const behavior = element('section', 'oa-setting-group')
  const page = element('div', 'oa-terminal-settings', appearance, behavior)
  root.append(page)
  const preview = mountPreview(appearance)
  const values = { ...host.settings }
  function bind<K extends keyof TerminalSettings>(key: K, refresh?: () => void) {
    return { value: values[key], onChange(value: TerminalSettings[K]) {
      values[key] = value
      refresh?.()
      host.save({ ...values })
    } }
  }
  const font = () => preview.font(values.font, values.fontSize)
  const contrast = () => preview.contrast(values.brightenDimText)
  const theme = () => {
    values.colors = values.theme === 'app' ? applicationColors(page) : solarizedDark
    preview.palette(values.colors)
  }
  font()
  theme()
  contrast()
  const fonts = choices(host.fonts, values.font)
  const shells = [
    { value: null, label: `电脑默认的（${host.defaultShell}）` },
    ...choices(host.shells, values.shell),
  ]
  const rows = [
    settingRow({ label: '字体', defaultValue: terminalDefaults.font,
      control: settingSelect({ ...bind('font', font), items: fonts }) }),
    settingRow({ label: '字号', defaultValue: terminalDefaults.fontSize,
      control: settingNumber({ ...bind('fontSize', font), ...terminalFontSize, unit: 'px' }) }),
    settingRow({ label: '配色', defaultValue: terminalDefaults.theme,
      control: settingSelect<TerminalSettings['theme']>({ ...bind('theme', theme), items: [
        { value: 'solarized-dark', label: 'iTerm2 Solarized Dark' }, { value: 'app', label: '跟软件一样' },
      ] }) }),
    settingRow({ label: '暗色字提亮', description: '看不清的暗字自动调亮一点', defaultValue: terminalDefaults.brightenDimText,
      control: settingSwitch(bind('brightenDimText', contrast)) }),
    settingRow({ label: '用哪个 shell', description: '只管以后新开的', defaultValue: terminalDefaults.shell,
      control: settingSelect({ ...bind('shell'), items: shells }) }),
    settingRow({ label: '往上能翻多少', defaultValue: terminalDefaults.history,
      control: settingNumber({ ...bind('history'), ...terminalHistory, jump: 1000, unit: '行' }) }),
    settingRow({ label: '选中就复制', defaultValue: terminalDefaults.copyOnSelect,
      control: settingSwitch(bind('copyOnSelect')) }),
  ]
  appearance.append(...rows.slice(0, 4).map(row => row.element))
  behavior.append(...rows.slice(4).map(row => row.element))
  return { dispose() {
    for (const row of rows) row.dispose()
    preview.dispose()
    page.remove()
    removeStyle()
  } }
}
