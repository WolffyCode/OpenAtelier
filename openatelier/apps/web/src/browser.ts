/** Release live sockets before the browser freezes a page in its navigation cache. */
import { beginSession } from './launch.ts'
import { openPage } from './page.ts'

function mount() {
  const opening = beginSession()
  if (!opening) return
  const dispose = openPage(document.body, opening)
  window.addEventListener('pagehide', dispose, { once: true })
}

mount()
window.addEventListener('pageshow', event => {
  if (event.persisted) mount()
})
