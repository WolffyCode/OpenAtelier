/** The line of facts about a plugin, and the buttons that share it and open its source. */
import { Icon } from '@openatelier/ui-brand/client/icons'
import { shortCount, shortDate, wholeCount } from './numbers.ts'
import type { PartProps } from './part-props.ts'
import type { ShownPlugin } from './shown-plugin.ts'
import css from './Plugins.module.css'

/**
 * Draw the facts: what is not known is left out. The date goes when there is no room for it beside the whole author.
 * @param props - the plugin, and whether its category is one of the facts.
 * @returns the line.
 */
export function PluginMeta({ plugin, t, language, showsCategory = false }: Pick<PartProps, 't' | 'language'> & {
  readonly plugin: ShownPlugin
  readonly showsCategory?: boolean
}) {
  const { category, downloads, author, publishedAt } = plugin
  const date = publishedAt === undefined ? undefined : shortDate(publishedAt, language)
  return <div className={css.meta}>
    {showsCategory && <span className={css.category}>{t(`category.${category}`)}</span>}
    {downloads !== undefined && <span className={css.downloads} title={t('downloads', { count: wholeCount(downloads.total, language) })}>
      <Icon name="lucide/download" size={12} />{shortCount(downloads.total, language)}
    </span>}
    {(author !== undefined || date !== undefined) && <span className={css.author}>
      {author !== undefined && <span title={author}>{author}</span>}
      {date !== undefined && <span className={css.date}>{author !== undefined && <i aria-hidden="true">·</i>}{date}</span>}
    </span>}
  </div>
}

const GITHUB_HOST = 'github.com'

/**
 * Draw the buttons about a plugin's page: copy its address, and open it.
 * @param props - the plugin and the model.
 * @returns the buttons; none for a plugin without a page, and no sharing of one that comes with the application.
 */
export function SourceButtons({ plugin, model, t }: Pick<PartProps, 'model' | 't'> & { readonly plugin: ShownPlugin }) {
  const { source, category } = plugin
  if (source === undefined) return null
  const isOnGitHub = new URL(source).hostname === GITHUB_HOST
  const name = t(isOnGitHub ? 'github' : 'source')
  return <>
    {category !== 'system' && <button type="button" className={css.quiet} title={t('share.about')} onClick={() => { void model.share(source) }}>
      <Icon name="lucide/share-2" size={14} /><span>{t('share')}</span>
    </button>}
    <a className={css.quiet} href={source} target="_blank" rel="noopener noreferrer" title={t('source.about')}>
      <Icon name={isOnGitHub ? 'brand/github' : 'lucide/code'} size={14} /><span>{name}</span>
    </a>
  </>
}
