import { agentsContract, type HostConnectionInfo, type ServiceStatus } from '@openatelier/sdk';

/**
 * 后台怎样：还在连、对话服务还没起好、列表还没到（`starting`）；连着（`online`）；断了，`retryAt` 是下次重试的时刻
 * （毫秒时间戳，不知道时为 `null`）。
 */
export type TreeBackend =
  | { readonly phase: 'starting' }
  | { readonly phase: 'online' }
  | { readonly phase: 'offline'; readonly retryAt: number | null };

const STARTING: TreeBackend = { phase: 'starting' };
const ONLINE: TreeBackend = { phase: 'online' };
const OFFLINE_WITHOUT_COUNTDOWN: TreeBackend = { phase: 'offline', retryAt: null };

/** 本机 host 不在线时：连上过以后再断一直算连不上，重连的那一下也不变回启动中，免得红条、黄条来回闪。 */
function disconnectedBackendOf(local: HostConnectionInfo): TreeBackend {
  if (local.state === 'offline') {
    return { phase: 'offline', retryAt: local.nextRetryAt };
  }
  const isFirstConnect = local.state === 'connecting' && local.hostId === null;
  return isFirstConnect ? STARTING : OFFLINE_WITHOUT_COUNTDOWN;
}

/** 本机 host 在线时看对话服务：崩了、被关了跟连不上一样，列表留着、点不动；还在启动、列表还没到算启动中。 */
function onlineBackendOf(
  agentsStatus: ServiceStatus | undefined,
  isListLoaded: boolean,
): TreeBackend {
  const isAgentsDown = agentsStatus?.available === false && agentsStatus.reason !== 'starting';
  if (isAgentsDown) {
    return OFFLINE_WITHOUT_COUNTDOWN;
  }
  const isAgentsReady = agentsStatus?.available !== false;
  return isAgentsReady && isListLoaded ? ONLINE : STARTING;
}

/** 树顶上的后台状态，照本机 host 的连接和对话列表算。 */
export function backendOf(
  local: HostConnectionInfo | undefined,
  isListLoaded: boolean,
): TreeBackend {
  if (local === undefined) {
    return STARTING;
  }
  if (local.state !== 'online') {
    return disconnectedBackendOf(local);
  }
  return onlineBackendOf(local.services[agentsContract.name], isListLoaded);
}
