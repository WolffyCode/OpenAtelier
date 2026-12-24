/** The question before a plugin goes: what becomes of its cards and of what it kept. */
import { useCallback, useState } from 'react'
import { SettingsQuestion } from '@openatelier/settings/client/parts'
import type { MarketView } from './market-model.ts'
import type { PartProps } from './part-props.ts'
import css from './Plugins.module.css'

/**
 * Ask before removing.
 * @param props - the plugin, how many cards show its content, the model and the copy.
 * @returns the question over the settings.
 */
export function RemoveQuestion({ removing, model, t }: Pick<PartProps, 'model' | 't'> & { readonly removing: NonNullable<MarketView['removing']> }) {
  const { plugin: { title, origin, category, installed }, cards } = removing
  const [deletesData, setDeletesData] = useState(false)
  const confirm = useCallback((): void => { model.remove(deletesData) }, [model, deletesData])
  const isFolder = origin === 'folder'
  const consequence = (): string => {
    if (isFolder) return t('detach.about')
    if (cards > 0) return t('remove.cards', { count: cards, name: title })
    return t(category === 'chat' ? 'remove.chat' : 'remove.about')
  }
  return <SettingsQuestion isDanger title={t(isFolder ? 'detach.title' : 'remove.title', { name: title })} cancelLabel={t('cancel')}
    confirmLabel={t(isFolder ? 'detach' : 'remove')} onCancel={model.close} onConfirm={confirm}>
    <p>{consequence()}</p>
    {installed?.keeps !== undefined && <label className={css.check}>
      <input type="checkbox" checked={deletesData} onChange={(event) => { setDeletesData(event.target.checked) }} />
      {t('remove.data', { data: installed.keeps })}
    </label>}
  </SettingsQuestion>
}
