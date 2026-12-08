import type { Conversation, HostConnectionInfo } from '@openatelier/sdk';

/**
 * agent对话框顶上那一条：连接层（连接中、连不上、被拒）、服务层（对话服务启动中、出了问题）、对话层（不在了）。
 * 没事时为 `null`。界面不出现「引擎」二字，用户不需要知道里面有个引擎。
 */
export type ChatBanner =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'offline'; readonly retryAt: number | null }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'missing' }
  | null;

const AGENTS_SERVICE = 'agents';
const STARTING = 'starting';

function connectionBanner(connection: HostConnectionInfo | undefined): ChatBanner {
  if (connection === undefined || connection.state === 'connecting') {
    return { kind: 'connecting' };
  }
  if (connection.state === 'offline') {
    return { kind: 'offline', retryAt: connection.nextRetryAt };
  }
  if (connection.state === 'rejected') {
    return { kind: 'rejected' };
  }
  const service = connection.services[AGENTS_SERVICE];
  if (service === undefined || service.available) {
    return null;
  }
  return service.reason === STARTING ? { kind: 'starting' } : { kind: 'unavailable' };
}

/** 先看连接和对话服务，都好了再看这个对话在后台还在不在。 */
export function chatBannerOf(
  connection: HostConnectionInfo | undefined,
  conversation: Conversation | undefined,
): ChatBanner {
  const banner = connectionBanner(connection);
  if (banner !== null) {
    return banner;
  }
  return conversation?.phase === 'missing' ? { kind: 'missing' } : null;
}
