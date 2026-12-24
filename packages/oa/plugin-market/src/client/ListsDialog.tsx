/** Where plugins come from: OpenAtelier's own list and those the user added, and the line that leads here. */
import { useCallback, useState, type SyntheticEvent } from 'react'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsButton, SettingsTextButton } from '@openatelier/settings/client/parts'
import { ItemButton } from './ItemButtons.tsx'
import type { MarketModel, MarketView } from './market-model.ts'
import type { PartProps } from './part-props.ts'
import { DialogFrame } from './PluginDialog.tsx'
import css from './Plugins.module.css'

const OFFICIAL_REPOSITORY = 'WolffyCode/OpenAtelier-plugins'
const OFFICIAL_SHORT_NAME = 'OpenAtelier-plugins'

/**
 * Draw the lists and the field that adds one.
 * @param props - the view, the model and the copy.
 * @returns the box over the settings.
 */
export function ListsDialog({ view, model, t }: Pick<PartProps, 'view' | 'model' | 't'>) {
  const [address, setAddress] = useState('')
  const { adding, addedLists, officialCount, list } = view
  const isReading = adding === 'reading'
  const add = useCallback((event: SyntheticEvent): void => {
    event.preventDefault()
    if (address.trim() === '' || isReading) return
    void model.addList(address).then((isAdded) => { if (isAdded) setAddress('') })
  }, [address, isReading, model])
  const isRefused = adding === 'unreadable' || adding === 'known'
  const officialNote = list.state === 'none' || list.state === 'loading' ? t('lists.outOfReach') : t('lists.count', { count: officialCount })
  return <DialogFrame label={t('lists')} className={css.lists} closeLabel={t('close')} onClose={model.close}>
    <h3>{t('lists')}</h3>
    <ul>
      <li><div><b>{t('lists.official')}</b><p>{OFFICIAL_REPOSITORY} · {officialNote}</p></div></li>
      {addedLists.map(({ url, name, count, isOutOfReach }) => <li key={url}>
        <div><b>{name}</b><p title={url}>{url} · {isOutOfReach ? t('lists.outOfReach') : t('lists.count', { count })}</p></div>
        <ItemButton id={url} run={model.removeList}>{t('lists.remove')}</ItemButton>
      </li>)}
    </ul>
    <form onSubmit={add}>
      <input type="text" aria-label={t('lists.address')} placeholder={t('lists.address')} value={address} disabled={isReading} spellCheck={false}
        data-modal-autofocus="" onChange={(event) => {
          setAddress(event.target.value)
          model.forgetRefusedList()
        }} />
      <button type="submit" hidden />
      <SettingsButton disabled={isReading} onClick={add}>{t(isReading ? 'lists.reading' : 'lists.add')}</SettingsButton>
    </form>
    <p data-tone={isRefused ? 'bad' : undefined} role={isRefused ? 'alert' : undefined}>
      {isRefused ? t(`lists.${adding}`) : t('lists.about')}
    </p>
  </DialogFrame>
}

type FootProps = PropsLocale<'oaPluginMarket'> & InjectFace<{ model: MarketModel; hooks: { view: HostObservable<MarketView> } }>

/**
 * Draw the line at the foot of the market: which lists its plugins come from.
 * @param props - the view, the model and the copy.
 * @returns the line.
 */
export function ListsLine({ model, useView, t }: FootProps) {
  const added = useView(view => view.addedLists)
  const names = [OFFICIAL_SHORT_NAME, ...added.map(({ name }) => name)].join(t('separator'))
  return <footer className={css.foot}>
    <span title={names}>{t('lists.from', { names })}</span>
    <SettingsTextButton onClick={model.openLists}>{t('lists.manage')}</SettingsTextButton>
  </footer>
}
