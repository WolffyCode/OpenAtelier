import { points } from '@openatelier/contracts-plugin'
import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { chatContributionIds, chatManifest } from '../../manifest.ts'
import type { ChatModel } from '../model/index.ts'
import { chatTile, childLink, mountChatContent } from '../views/index.ts'
import { Sessions } from './sessions.ts'

/** Official conversation component. The window owns models independently of whichever view is selected. */
export const chatPlugin: Builtin = {
  manifest: chatManifest,
  activate(context) {
    context.model(points.chatModel, (connection, events) => new Sessions(connection, events))
    context.tile(chatContributionIds.tile, chatTile)
    context.link(chatContributionIds.child, childLink)
    context.action(points.newChat, ({ open }) => open({ kind: chatTile.kind }))
    context.view<ChatModel>(points.chatView, ({ root, model, reconnect, read, tab }) => {
      if (!model) throw new Error('Missing conversation model')
      return mountChatContent(root, model, { onReconnect: reconnect, onRead: read, scroll: tab?.scroll })
    })
  },
}
