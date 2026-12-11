import type { CancelSignal, HostConnections, HostId } from '@openatelier/sdk';

const ONLINE = 'online';

/** 这台 host 此刻在不在线。刚启动、刷新页面后还没连上时不在线：这时读会马上回「连不上」，要等它连上再读。 */
export function isHostOnline(hosts: HostConnections, hostId: HostId): boolean {
  return hosts.get(hostId)?.state === ONLINE;
}

/** 等这台 host 在线：已经在线马上兑现成真；`signal` 先取消了兑现成假。 */
export function untilHostOnline(
  hosts: HostConnections,
  hostId: HostId,
  signal: CancelSignal,
): Promise<boolean> {
  if (isHostOnline(hosts, hostId)) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const finish = (isOnline: boolean): void => {
      stopFollowing();
      stopWaiting();
      resolve(isOnline);
    };
    const stopFollowing = hosts.subscribe(() => {
      if (isHostOnline(hosts, hostId)) {
        finish(true);
      }
    });
    const stopWaiting = signal.onCancel(() => finish(false));
  });
}
