import { points, type PluginManifest } from '@openatelier/contracts-plugin'

export const chatIcon = { glyph:'g-chat',color:'sky' } as const
export const chatContributionIds = { tile:'oa:chat.tile', child:'oa:chat.subagent' } as const
export const chatTileDeclaration = {
  kind:'tile', id:chatContributionIds.tile, point:points.tiles, label:'对话', icon:chatIcon.glyph, action:points.newChat,
} as const
export const chatChildDeclaration = {
  kind:'link', id:chatContributionIds.child, point:points.links, label:'子 agent', icon:'oi/toolwindows/agents',
} as const

/** Data-only entry consumed by both the composition root and the registered client. */
export const chatManifest: PluginManifest = {
  id:'oa:chat', name:'对话', icon:chatIcon, version:'1.0.0', permissions:[], apis:[],
  description: '在画布中新建对话、继续历史会话，也可打开关联的子对话。',
  contributes:[
    { kind:'model',id:points.chatModel,point:points.chatModel },
    { kind:'view',id:points.chatView,point:points.chatView },
    { kind:'action',id:points.newChat,point:points.newChat,label:'新会话',icon:'session-new' },
    chatTileDeclaration,
    chatChildDeclaration,
  ],
}
