import { element, installStyle, settingNumber, settingRow, settingSelect, settingsStyle, settingSwitch } from '@openatelier/frontend-ui-base'
import { mountPreview } from './preview.ts'
import { terminalSettingsStyle } from './styles.ts'

export interface TerminalSettings {
  fontFamily: string
  fontSize: number
  palette: 'solarized' | 'application'
  brighten: boolean
  shell: string | null
  history: number
  copyOnSelect: boolean
}

export const terminalDefaults: Readonly<TerminalSettings> = {
  fontFamily: 'Monaco', fontSize: 12, palette: 'solarized', brighten: false, shell: null, history: 10000, copyOnSelect: true,
}

interface SettingsHost {
  settings: Readonly<TerminalSettings>
  fonts: readonly string[]
  defaultShell: string
  shells: readonly string[]
  running: number
  update<K extends keyof TerminalSettings>(key: K, value: TerminalSettings[K]): void
  showRunning(trigger: HTMLElement): void
}

function runningRow(host: SettingsHost) {
  const button = element('button', 'oa-terminal-list', '查看…')
  button.type = 'button'
  button.onclick = () => host.showRunning(button)
  const description = `${host.running} 个。关掉网页它们也在，退出软件才结束`
  const copy = element('div', 'oa-setting-copy', element('div', 'oa-setting-title', '还在跑的终端'),
    element('div', 'oa-setting-description', description))
  return element('section', '', element('div', 'oa-setting', copy, element('div', 'oa-setting-control', button)))
}

/**
 * @param root - Content region supplied by the settings host.
 * @param host - Current values, available fonts and shells, and commands owned by the caller.
 * @returns Cleanup for the preview, controls and stylesheet.
 */
export function mountTerminalSettings(root: HTMLElement, host: SettingsHost) {
  const removeStyle = installStyle(settingsStyle + terminalSettingsStyle)
  const appearance = element('section')
  const behavior = element('section')
  const page = element('div', 'oa-terminal-settings', appearance, behavior, runningRow(host))
  root.append(page)
  const preview = mountPreview(appearance)
  const values = { ...host.settings }
  function bind<K extends keyof TerminalSettings>(key: K, refresh?: () => void) {
    return { value: values[key], onChange(value: TerminalSettings[K]) {
      values[key] = value
      refresh?.()
      host.update(key, value)
    } }
  }
  const font = () => preview.font(values.fontFamily, values.fontSize)
  const palette = () => preview.palette(values.palette === 'application')
  const contrast = () => preview.contrast(values.brighten)
  font()
  palette()
  contrast()
  const fonts = host.fonts.map(value => ({ value, label: value }))
  const shells = [
    { value: null, label: `电脑默认的（${host.defaultShell}）` },
    ...host.shells.map(value => ({ value, label: value })),
  ]
  const rows = [
    settingRow({ label: '字体', defaultValue: terminalDefaults.fontFamily,
      control: settingSelect({ ...bind('fontFamily', font), items: fonts }) }),
    settingRow({ label: '字号', defaultValue: terminalDefaults.fontSize,
      control: settingNumber({ ...bind('fontSize', font), min: 8, max: 32, unit: 'px' }) }),
    settingRow({ label: '配色', defaultValue: terminalDefaults.palette,
      control: settingSelect<TerminalSettings['palette']>({ ...bind('palette', palette), items: [
        { value: 'solarized', label: 'iTerm2 Solarized Dark' }, { value: 'application', label: '跟软件一样' },
      ] }) }),
    settingRow({ label: '暗色字提亮', description: '看不清的暗字自动调亮一点', defaultValue: terminalDefaults.brighten,
      control: settingSwitch(bind('brighten', contrast)) }),
    settingRow({ label: '用哪个 shell', description: '只管以后新开的', defaultValue: terminalDefaults.shell,
      control: settingSelect({ ...bind('shell'), items: shells }) }),
    settingRow({ label: '往上能翻多少', defaultValue: terminalDefaults.history,
      control: settingNumber({ ...bind('history'), min: 0, unit: '行' }) }),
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
