/** Capture the top-level settings channel before application or user plugins can mount. */
import { openManagement } from '@openatelier/frontend-backend-client'
import { beginSession } from './launch.ts'
import { openPage } from './page.ts'

function mount() {
  const marker = document.querySelector<HTMLMetaElement>('meta[name=oa-host]')
  const ticket = window.top === window && !window.opener ? marker?.content : undefined
  marker?.remove()
  if (location.pathname === '/oa:wire/' + location.port + '/host') {
    history.replaceState(history.state, '', '/' + location.search + location.hash)
  }
  const opening = beginSession()
  if (!opening) return
  const management = openManagement(ticket)
  const dispose = openPage(document.body, opening, management.client)
  window.addEventListener('pagehide', () => {
    management.close()
    dispose()
  }, { once: true })
}

mount()
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})
