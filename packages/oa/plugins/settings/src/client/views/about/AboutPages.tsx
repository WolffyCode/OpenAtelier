import { useSyncExternalStore } from 'react'
import type { SettingsPage } from '@openatelier/frontend-plugin-kernel'
import { mountReact } from '@openatelier/frontend-ui-react'
import { worksPage } from '../../../manifest.ts'
import { AboutPage, type AboutHost } from './AboutPage.tsx'
import { WorksPage } from './WorksPage.tsx'

type Page = Pick<SettingsPage, 'current' | 'show' | 'onShow' | 'failed'>

function AboutPages({ host, page }: { readonly host: AboutHost; readonly page: Page }) {
  const shown = useSyncExternalStore(page.onShow, page.current)
  if (shown === worksPage) return <WorksPage />
  return <AboutPage host={host} openWorks={() => { page.show(worksPage) }} />
}

/** The about page and the one below it. */
export function mountAboutPages(root: HTMLElement, host: AboutHost, page: Page): () => void {
  return mountReact(root, <AboutPages host={host} page={page} />, () => page.failed('broken'))
}
