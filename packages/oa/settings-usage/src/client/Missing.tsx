/** What the numbers leave out: the box behind the line at the end of the page. @module */
import { SettingsDialog } from '@openatelier/settings/client/parts'
import type { UsageLocaleKey } from './locales.ts'
import type { Words } from './words.ts'
import css from './Usage.module.css'

interface Part { readonly title: UsageLocaleKey; readonly items: readonly UsageLocaleKey[] }

const PARTS: readonly Part[] = [
  { title: 'missing.all', items: ['missing.all.elsewhere', 'missing.all.stopped'] },
  { title: 'missing.deepseek', items: ['missing.deepseek.title'] },
  { title: 'missing.claude', items: ['missing.claude.small', 'missing.claude.cleared'] },
  { title: 'missing.codex', items: ['missing.codex.old'] },
]

/**
 * Draw the box.
 * @param props - closing it and the copy.
 * @returns the box.
 */
export function Missing({ onClose, t }: { readonly onClose: () => void; readonly t: Words }) {
  return <SettingsDialog label={t('missing')} className={css.missing} closeLabel={t('close')} onClose={onClose}>
    <h2>{t('missing')}</h2>
    <div>
      {PARTS.map(({ title, items }) => <section key={title}>
        <h4>{t(title)}</h4><ul>{items.map(item => <li key={item}>{t(item)}</li>)}</ul>
      </section>)}
      <h4>{t('missing.money')}</h4><p>{t('missing.money.about')}</p>
    </div>
  </SettingsDialog>
}
