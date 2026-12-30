import { useState } from 'react'
import type { PluginRecord } from '@openatelier/contracts-plugin'
import { SettingsButton } from '@openatelier/frontend-ui-react'
import { offeredModes, permissionLabel } from '../model/index.ts'
import { blocked, type PluginControls } from './parts.ts'
import css from './Plugins.module.css'

type Props = { plugin: PluginRecord; controls: PluginControls }

function Priority({ plugin, controls }: Props) {
  const [value, setValue] = useState(String(plugin.priority))
  const priority = Number(value)
  const valid = value.trim() && Number.isSafeInteger(priority) && Math.abs(priority) <= 10_000 && priority !== plugin.priority
  return <div className={css.option}>
    <span>优先级<small>数字越大，越优先使用</small></span>
    <input className="oa-name-field" type="number" aria-label="优先级" required min={-10000} max={10000} step={1}
      value={value} disabled={blocked(controls)} onChange={event => setValue(event.target.value)} />
    <SettingsButton disabled={!valid || blocked(controls)}
      onClick={event => controls.submit(event.nativeEvent, plugin, { job: 'priority', value: priority })}>保存优先级</SettingsButton>
  </div>
}

/** Keep the user's current number while other plugins change. */
export function Preferences({ plugin, controls }: Props) {
  const catalog = controls.model.catalog!
  return <>
    <Priority key={plugin.priority} plugin={plugin} controls={controls} />
    {offeredModes(catalog, plugin).map((slot) => {
      const selected = catalog.preferences[slot]
      const current = selected === plugin.manifest.id
      const name = catalog.plugins.find(p => p.kind !== 'public' && p.manifest.id === selected)?.manifest.name
      const label = plugin.manifest.contributes.find(c => c.point === slot)?.label ?? permissionLabel(slot)
      const hint = name ? '已指定「' + name + '」' : '按优先级选择'
      return <div key={slot} className={css.option}>
        <span>{label}<small>{slot} · {hint}</small></span>
        <SettingsButton title={slot} data-oa-preference={slot} disabled={blocked(controls)}
          onClick={event => controls.submit(event.nativeEvent, plugin, { job: 'prefer', slot, select: !current })}>
          {current ? '取消指定' : '指定使用'}
        </SettingsButton>
      </div>
    })}
  </>
}
