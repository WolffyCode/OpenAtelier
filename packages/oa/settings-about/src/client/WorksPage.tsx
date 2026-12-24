/** The page under the about page: the works this product contains, with their licenses. */
import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@openatelier/settings/client/contract'
import { SettingsGroup, SettingsRow, SettingsTextButton, SettingsValue } from '@openatelier/settings/client/parts'
import css from './AboutPage.module.css'

type Works = typeof import('./works.ts')

/** The texts open under a list that fills the page: bring them in sight. */
function showFromTop(text: HTMLElement | null): void {
  text?.scrollIntoView({ block: 'nearest' })
}

/** Draw the page.
 * @param props - the copy.
 * @returns the page; blank until the list is loaded.
 */
export function WorksPage({ t }: PropsRuntime<'oa.settings.page'> & PropsLocale<'oaAbout'>) {
  const [works, setWorks] = useState<Works>()
  const [isTextShown, setTextShown] = useState(false)
  const toggleText = useCallback(() => { setTextShown(isShown => !isShown) }, [])
  useEffect(() => {
    let isGone = false
    void import('./works.ts').then((loaded) => { if (!isGone) setWorks(loaded) })
    return () => { isGone = true }
  }, [])
  if (works === undefined) return null
  return <>
    <SettingsGroup>
      {works.WORKS.map(({ name, license }) => <SettingsRow key={name} name={name}><SettingsValue>{license}</SettingsValue></SettingsRow>)}
    </SettingsGroup>
    <p className={css.licenseText}>
      <SettingsTextButton aria-expanded={isTextShown} onClick={toggleText}>{t(isTextShown ? 'works.hideText' : 'works.showText')}</SettingsTextButton>
    </p>
    {isTextShown && <pre ref={showFromTop} className={css.licenses} tabIndex={0} aria-label={t('works.text')}>{works.LICENSES}</pre>}
  </>
}
