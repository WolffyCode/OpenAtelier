/** The page under the about page: the works this product contains, with their licenses. */
import { useState } from 'react'
import { SettingsGroup, SettingsRow, SettingsTextButton, SettingsValue } from '@openatelier/frontend-ui-react'
import { LICENSES, WORKS } from './works-list.ts'
import css from './AboutPage.module.css'

/** The texts open under a list that fills the page: bring them in sight. */
function showFromTop(text: HTMLElement | null) { text?.scrollIntoView({ block: 'nearest' }) }

export function WorksPage() {
  const [isTextShown, setTextShown] = useState(false)
  return <>
    <SettingsGroup>
      {WORKS.map(({ name, license }) => <SettingsRow key={name} name={name}><SettingsValue>{license}</SettingsValue></SettingsRow>)}
    </SettingsGroup>
    <p className={css.licenseText}>
      <SettingsTextButton aria-expanded={isTextShown} onClick={() => { setTextShown(!isTextShown) }}>
        {isTextShown ? '收起许可文件' : '打开完整的许可文件'}
      </SettingsTextButton>
    </p>
    {isTextShown && <pre ref={showFromTop} className={css.licenses} tabIndex={0} aria-label="许可文件">{LICENSES}</pre>}
  </>
}
