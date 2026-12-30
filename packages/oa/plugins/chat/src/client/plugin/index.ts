import { points } from '@openatelier/contracts-plugin'
import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { chatContributionIds, chatManifest } from '../../manifest.ts'
import type { ChatViewModel } from '../model/index.ts'
import { chatTile, childLink, mountChatContent } from '../views/index.ts'
import { Sessions } from './sessions.ts'

/** Official conversation component. The window owns models independently of whichever view is selected. */
export const chatPlugin: Builtin = {
  manifest: chatManifest,
  activate(context) {
    context.model(points.chatModel, services => new Sessions(services))
    context.tile(chatContributionIds.tile, chatTile)
    context.link(chatContributionIds.child, childLink)
    context.action(points.newChat, ({ open }) => open({ kind: chatTile.kind }))
    context.action(points.openAgent, ({ open, tab, input }) => {
      if (!tab?.hostId || !input || typeof input !== 'object' || !('hostId' in input) || input.hostId !== tab.hostId ||
        !('agentId' in input) || typeof input.agentId !== 'string' || !input.agentId) throw new Error('来源对话地址无效')
      return open({ kind: chatTile.kind, beside: tab.id, target: { agentId: input.agentId } })
    })
    context.view<ChatViewModel>(points.chatView, ({ root, model, reconnect, read, tab, chat }) => {
      if (!model) throw new Error('Missing conversation model')
      return mountChatContent(root, model, { chat, onReconnect: reconnect, onRead: read, reading: tab?.reading })
    })
  },
}
