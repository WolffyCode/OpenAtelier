/** The bar both plugin pages share: which of the two is shown, looking for newer versions, updating all and adding. */
import { useCallback, useEffect, useState } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { SettingsButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { PartProps } from './part-props.ts'
import css from './Plugins.module.css'

const MINUTE_MS = 60_000
const MINUTES_OF_HOUR = 60

/** How long ago the lists were fetched, counting on while the page is open. */
function Checked({ view, t }: Pick<PartProps, 'view' | 't'>) {
  const [now, setNow] = useState(() => Date.now())
  const { state, fetchedAt } = view.list
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, MINUTE_MS)
    return () => { clearInterval(timer) }
  }, [fetchedAt])
  const words = (): string => {
    if (view.isChecking) return t('checking')
    if (state !== 'fresh' || fetchedAt === undefined) return ''
    const minutes = Math.floor((now - fetchedAt) / MINUTE_MS)
    if (minutes < 1) return t('checked.now')
    return minutes < MINUTES_OF_HOUR ? t('checked.minutes', { count: minutes }) : t('checked.hours', { count: Math.floor(minutes / MINUTES_OF_HOUR) })
  }
  return <span className={css.checked} role="status">{words()}</span>
}

/** The two ways to add a plugin that is in no list. */
function AddButton({ model, t }: Pick<PartProps, 'model' | 't'>) {
  const [isOpen, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const choose = useCallback((id: string): void => {
    setOpen(false)
    void (id === 'file' ? model.pickPackage() : model.pickFolder())
  }, [model])
  const button = <button type="button" className={css.add} aria-haspopup="menu" aria-expanded={isOpen} onClick={() => { setOpen(!isOpen) }}>
    <Icon name="lucide/plus" size={16} />{t('add')}<Icon name="lucide/chevron-down" size={13} />
  </button>
  return <Menu open={isOpen} portal autoFocus align="end" anchor={button} onClose={close} items={[
    { id: 'file', label: t('add.file'), icon: <Icon name="lucide/file-down" size={16} /> },
    { id: 'folder', label: t('add.folder'), icon: <Icon name="lucide/folder" size={16} /> },
  ]} onSelect={choose} />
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
  const tab = (id: string, name: string, count?: number) => <button type="button" role="tab" aria-selected={pageId === id} onClick={() => { openPage(id) }}>
    {name}{count !== undefined && <small>{count}</small>}
  </button>
  return <div className={css.bar}>
    <div className={css.tabs} role="tablist">
      {tab(SETTINGS_PAGES.uiPluginsInstalled, t('tab.installed'), installed)}
      {tab(SETTINGS_PAGES.uiPluginsMarket, t('tab.market'))}
    </div>
    <Checked view={view} t={t} />
    <button type="button" className={css.refresh} title={t('check')} aria-label={t('check')} data-turning={view.isChecking ? '' : undefined}
      onClick={model.checkNow}><Icon name="general/refresh" size={16} /></button>
    {updatable > 0 && canUpdate && <SettingsButton isSoft icon="lucide/download" onClick={model.updateAll}>{t('update.all', { count: updatable })}</SettingsButton>}
    <AddButton model={model} t={t} />
  </div>
}
