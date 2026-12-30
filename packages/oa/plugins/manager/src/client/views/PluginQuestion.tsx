// Adapted from OpenAtelier 2.0 plugin-market RemoveQuestion (MIT, see NOTICE).
import type { PluginRecord } from '@openatelier/contracts-plugin'
import { SettingsQuestion } from '@openatelier/frontend-ui-react'
import { affectedPlugins, permissionLabel, type Selection } from '../model/index.ts'
import { blocked, type PluginControls } from './parts.ts'
import { t } from './locales.ts'
import css from './Plugins.module.css'

export type Review = {
  item: PluginRecord
  revision: number
  job: 'install' | 'uninstall'
  selection?: Selection
  source?: string
}

/** Keep the reviewed identity and permission list visible until the owner confirms. */
function Install({ plugin, source }: { plugin: PluginRecord; source?: string }) {
  const { manifest, digest } = plugin
  return <div className={css.review}>
    <p>{source ?? '本机插件目录 · data/plugins/'}</p>
    <div className={css.identity}><b>{manifest.name} · {manifest.version}</b>
      <code>{manifest.id}</code><code>SHA-256  {digest}</code>
    </div>
    <p>只安装当前核对的版本，安装后默认停用。更换文件需要重新授权。</p>
    {manifest.frontend && <p>启用后，前端代码与应用在同一页面运行，能读取页面内容并执行操作。只授权你信任的代码。</p>}
    <b>权限申请 · {manifest.permissions.length}</b>
    {manifest.permissions.length
      ? <ul>{manifest.permissions.map(id => <li key={id}>{permissionLabel(id)}<code>{id}</code></li>)}</ul>
      : <p>未申请额外权限</p>}
  </div>
}

function Remove({ plugin, controls }: { plugin: PluginRecord; controls: PluginControls }) {
  const { manifest } = plugin
  const count = controls.count(manifest.id)
  const dependents = affectedPlugins(controls.model.catalog!, plugin)
  return <div className={css.review}>
    <b>{manifest.id} · {manifest.version}</b>
    <p>卸载后将移除插件功能和指定偏好。原始文件和已保存的画布数据会保留。{t('remove.about')}</p>
    {count > 0 && <p>画布上的 {count} 张卡会保留，重新安装并启用后可继续使用。</p>}
    {dependents.length > 0 && <p>依赖此插件的功能将无法使用，涉及「{dependents.join('」「')}」。</p>}
  </div>
}

export function PluginQuestion({ review, controls, cancel }: { review: Review; controls: PluginControls; cancel(): void }) {
  const { item, job, selection, source } = review
  const installing = job === 'install'
  const name = item.manifest.name
  return <div data-oa-plugin-confirm="">
    <SettingsQuestion isDanger={!installing} holds={installing ? 'lists' : 'words'}
      title={installing ? '安装「' + name + '」？' : t('remove.title', { name })}
      cancelLabel={t('cancel')} confirmLabel={installing ? '授权并安装' : t('remove')}
      isConfirmDisabled={blocked(controls)} onCancel={cancel}
      onConfirm={event => controls.submit(event.nativeEvent, item, installing ? { job: 'install', selection } : { job: 'uninstall' })}>
      {installing ? <Install plugin={item} source={source} /> : <Remove plugin={item} controls={controls} />}
    </SettingsQuestion>
  </div>
}
