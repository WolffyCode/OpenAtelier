// Adapted from OpenAtelier 2.0 plugin-market PageBar (MIT, see NOTICE).
import { Icon, SettingsAddButton, SettingsBar, SettingsRefresh, useMinutesSince } from '@openatelier/frontend-ui-react'
import { managerTabs } from '../../manifest.ts'
import { blocked, type PluginControls } from './parts.ts'
import { t } from './locales.ts'

function useCheckedWords({ model }: PluginControls, reading: boolean) {
  const minutes = useMinutesSince(model.checkedAt)
  if (reading) return '正在核对…'
  if (model.checking) return t('checking')
  if (!model.available || model.catalog?.settingsIssue || minutes === undefined) return ''
  if (minutes < 1) return t('checked.now')
  return minutes < 60 ? t('checked.minutes', { count: minutes }) : t('checked.hours', { count: Math.floor(minutes / 60) })
}

export function PageBar({ pageId, openPage, count, controls, reading, choose }: {
  pageId: string
  openPage(id: string): void
  count: number
  controls: PluginControls
  reading: boolean
  choose(folder: boolean): void
}) {
  const { model } = controls
  const checked = useCheckedWords(controls, reading)
  const tabs = [
    { id: managerTabs.installed, name: t('tab.installed'), count },
    { id: managerTabs.market, name: t('tab.market') },
  ]
  return <SettingsBar tabs={tabs} shown={pageId} onPick={openPage}>
    <SettingsRefresh words={checked} label={t('check')} isTurning={model.checking}
      isDisabled={reading || model.checking || !!model.pending} onRefresh={() => void model.refresh()} />
    <SettingsAddButton label={t('add')} isDisabled={reading || blocked(controls)} onPick={id => choose(id === 'folder')} items={[
      { id: 'file', label: t('add.file'), icon: <Icon name="lucide/file-down" size={16} /> },
      { id: 'folder', label: t('add.folder'), icon: <Icon name="lucide/folder" size={16} /> },
    ]} />
  </SettingsBar>
}
