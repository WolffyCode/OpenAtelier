import type { ApiDeclaration, Schema } from '@openatelier/contracts-plugin'
import { terminalInfo, type TerminalInfo } from './terminal.ts'

/** What stops with the application. */
export interface Interrupted {
  terminals: TerminalInfo[]
}

const none: Schema = { type: 'object', properties: {} }

function declare(id: string, summary: string, output: Schema): ApiDeclaration & { type: 'call' } {
  return { type: 'call', id, summary, permission: 'oa:app.manage', input: none, output }
}

/** The whole application, for its own pages only. Plugins cannot hold this permission. */
export const lifecycleApis = {
  /** Output {@link Interrupted}. Ask before quitting, because nothing here can be undone. */
  interrupted: declare('oa:app.interrupted', '列出退出软件时会停掉什么', {
    type: 'object', properties: { terminals: { type: 'array', items: terminalInfo } }, required: ['terminals'],
  }),
  /** Returns once the guard has accepted the request. The connection then closes for good. */
  quit: declare('oa:app.quit', '退出软件，停掉所有终端和对话', none),
}
