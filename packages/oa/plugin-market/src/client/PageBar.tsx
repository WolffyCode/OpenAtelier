/** The bar both plugin pages share: which of the two is shown, looking for newer versions, updating all and adding. */
import { useCallback } from 'react'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { SettingsAddButton, SettingsBar, SettingsButton, SettingsRefresh, useMinutesSince } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { PartProps } from './part-props.ts'

const MINUTES_OF_HOUR = 60

/** How long ago the lists were fetched. */
function useCheckedWords({ view, t }: Pick<PartProps, 'view' | 't'>): string {
  const { state, fetchedAt } = view.list
  const minutes = useMinutesSince(fetchedAt)
  if (view.isChecking) return t('checking')
  if (state !== 'fresh' || minutes === undefined) return ''
  if (minutes < 1) return t('checked.now')
  return minutes < MINUTES_OF_HOUR ? t('checked.minutes', { count: minutes }) : t('checked.hours', { count: Math.floor(minutes / MINUTES_OF_HOUR) })
}

/**
 * Draw the bar.
 * @param props - the page shown, how to turn to the other, and the page's parts.
 * @returns the bar, which stays at the top while the page scrolls.
 */
export function PageBar({ pageId, openPage, view, model, t }: PartProps & {
  readonly pageId: string
  readonly openPage: (pageId: string) => void
}) {
  const installed = view.plugins.filter(plugin => plugin.installed !== undefined).length + view.systems.length
  const updatable = model.updatable().length
  const canUpdate = view.list.state === 'fresh' || view.list.state === 'refused'
  const checked = useCheckedWords({ view, t })
  const add = useCallback((id: string): void => { void (id === 'file' ? model.pickPackage() : model.pickFolder()) }, [model])
  const tabs = [
    { id: SETTINGS_PAGES.uiPluginsInstalled, name: t('tab.installed'), count: installed },
    { id: SETTINGS_PAGES.uiPluginsMarket, name: t('tab.market') },
  ]
  return <SettingsBar tabs={tabs} shown={pageId} onPick={openPage}>
    <SettingsRefresh words={checked} label={t('check')} isTurning={view.isChecking} onRefresh={model.checkNow} />
    {updatable > 0 && canUpdate && <SettingsButton isSoft icon="lucide/download" onClick={model.updateAll}>{t('update.all', { count: updatable })}</SettingsButton>}
    <SettingsAddButton label={t('add')} onPick={add} items={[
      { id: 'file', label: t('add.file'), icon: <Icon name="lucide/file-down" size={16} /> },
      { id: 'folder', label: t('add.folder'), icon: <Icon name="lucide/folder" size={16} /> },
    ]} />
  </SettingsBar>
}
