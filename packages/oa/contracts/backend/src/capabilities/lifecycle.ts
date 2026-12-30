import type { LocalApi, Schema } from '@openatelier/contracts-plugin'
import { terminalInfo, type TerminalInfo } from './terminal.ts'

export interface InterruptedConversation {
  id: string
  title: string | null
}

/** What stops with the application. */
export interface Interrupted {
  terminals: TerminalInfo[]
  /** Null if Paseo did not answer, so nobody knows which ones are running. */
  conversations: InterruptedConversation[] | null
}

/** 'page' on a save is a receipt for this page in this round only. */
export type ApplicationUpdate = { state: 'saving'; page: string } | { state: 'deferred'; page: string; message: string } | null
export type LayoutSaved = { page: string; saved: boolean }

const conversation: Schema = {
  type: 'object', properties: { id: { type: 'string' }, title: { type: 'string', nullable: true } }, required: ['id', 'title'],
}
const none: Schema = { type: 'object', properties: {} }

function declare<T extends LocalApi['type']>(
  type: T, id: string, summary: string, input: Schema, output: Schema,
): LocalApi & { type: T } {
  return { type, id, summary, permission: 'oa:app.manage', input, output }
}

/** The whole application, for its own pages only. Plugins cannot hold this permission. */
export const lifecycleApis = {
  /** Output {@link Interrupted}. Ask before quitting, because nothing here can be undone. */
  interrupted: declare('call', 'oa:app.interrupted', '列出退出软件时会停掉什么', none, {
    type: 'object', required: ['terminals', 'conversations'],
    properties: { terminals: { type: 'array', items: terminalInfo }, conversations: { type: 'array', nullable: true, items: conversation } },
  }),
  /** Returns once the guard has accepted the request. The connection then closes for good. */
  quit: declare('call', 'oa:app.quit', '退出软件，停掉所有终端和对话', none, none),
  /** A window only reports which kind it is. Output: {@link ApplicationUpdate}. */
  update: declare('subscribe', 'oa:app.update', '换新版前通知页面保存画布', {
    type: 'object', required: ['client'], properties: { client: { type: 'boolean' } },
  }, {
    type: 'object', nullable: true, required: ['state', 'page'],
    properties: { state: { type: 'string', enum: ['saving', 'deferred'] }, page: { type: 'string' }, message: { type: 'string' } },
  }),
  /** Input: {@link LayoutSaved}. */
  saved: declare('call', 'oa:app.update.saved', '报告本页画布是否已保存', {
    type: 'object', required: ['page', 'saved'], properties: { page: { type: 'string' }, saved: { type: 'boolean' } },
  }, none),
}
