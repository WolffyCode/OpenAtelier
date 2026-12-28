/** Page navigation and the currently mounted chat. */
import type { BackendConnection } from '@openatelier/frontend-backend-client'
import { createChatModel, type ChatModel } from '@openatelier/plugin-chat/model'
import { mountChatPage } from '@openatelier/plugin-chat/views'
import { PageConnection } from './connection.ts'
import { address, restore, track } from './navigation.ts'

/** @param root Empty document host for the standard view.
 * @param opening Current session negotiation or a rejected launch.
 * @returns Release the page without cancelling an agent.
 */
export function openPage(root: HTMLElement, opening: Promise<BackendConnection>) {
  const connection = new PageConnection()
  void connection.open(opening)
  let model: ChatModel | undefined
  let untrack: (() => void) | undefined
  const page = mountChatPage(root, {
    onNew: () => navigate('/' + address(null)),
    onClose: () => navigate('/'),
    onReconnect: () => connection.reconnect(),
  })

  function release() {
    connection.select()
    untrack?.()
    untrack = undefined
    void model?.dispose()
    model = undefined
  }

  function display() {
    release()
    const card = restore(location.search, history.state)
    if (!card) return page.show(null)
    model = createChatModel(card)
    untrack = track(model)
    page.show(model)
    connection.select(model)
  }

  function navigate(url: string) {
    history.pushState(null, '', url)
    display()
  }

  display()
  window.addEventListener('popstate', display)
  return () => {
    window.removeEventListener('popstate', display)
    page.dispose()
    release()
    connection.close()
  }
}
