// Adapted from OpenAtelier 2.0 plugin-market PluginMeta (MIT, see NOTICE).
import type { PluginRecord } from '@openatelier/contracts-plugin'
import { Icon } from '@openatelier/frontend-ui-react'
import { shortCount, shortDate, wholeCount } from '../model/numbers.ts'
import { category } from '../model/selection.ts'
import { t } from './locales.ts'
import css from './Plugins.module.css'

const language = 'zh-CN'

/** The date wraps out of sight before the author is shortened. */
export function PluginMeta({ plugin, showsCategory = false }: { plugin: PluginRecord; showsCategory?: boolean }) {
  const { downloads, publishedAt, manifest: { author } } = plugin
  const group = showsCategory && category(plugin)
  const date = publishedAt === undefined ? undefined : shortDate(publishedAt, language)
  return <div className={css.meta}>
    {group && <span className={css.category}>{t(`category.${group}`)}</span>}
    {downloads !== undefined && <span className={css.downloads} title={t('downloads', { count: wholeCount(downloads.total, language) })}>
      <Icon name="lucide/download" size={12} />{shortCount(downloads.total, language)}
    </span>}
    {(author !== undefined || date !== undefined) && <span className={css.author}>
      {author !== undefined && <span title={author}>{author}</span>}
      {date !== undefined && <span className={css.date}>{author !== undefined && <i aria-hidden="true">·</i>}{date}</span>}
    </span>}
  </div>
}

/** The desktop shell handles an ordinary new-window link, just like the About page. */
export function SourceLink({ plugin }: { plugin: PluginRecord }) {
  const { source } = plugin.manifest
  if (!source) return null
  const github = new URL(source).hostname === 'github.com'
  return <a className={css.quiet} href={source} target="_blank" rel="noopener noreferrer" title={t('source.about')}>
    <Icon name={github ? 'brand/github' : 'lucide/code'} size={14} /><span>{t(github ? 'github' : 'source')}</span>
  </a>
}
