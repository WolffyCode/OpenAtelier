/** Release live sockets before the browser freezes a page in its navigation cache. */
import { openPage } from './page.ts'

let dispose = openPage(document.body)
window.addEventListener('pagehide', () => dispose())
window.addEventListener('pageshow', event => {
  if (event.persisted) dispose = openPage(document.body)
})
