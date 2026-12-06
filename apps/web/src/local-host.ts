import type { HostConnections } from '@openatelier/sdk';
import type { LocalHostEndpoint, LocalHostSource } from './desktop-bridge.ts';

/**
 * 把本机 host 登记进 `ctx.hosts`，标成本机：等来源给出地址和凭据再登记；host 重新拉起换了地址时，撤掉旧的、登记新的。
 * 地址没变时什么都不用做：凭据一次会话不变，连接照常退避重连就回来了（需求 0037）。
 * @returns 撤掉登记、不再跟着变的函数
 */
export async function registerLocalHost(
  hosts: HostConnections,
  source: LocalHostSource,
): Promise<() => Promise<void>> {
  const register = (endpoint: LocalHostEndpoint): (() => Promise<void>) =>
    hosts.add({ ...endpoint, isLocal: true });
  let unregister = register(await source.current());
  // 换地址排成一条队：上一次还没撤完就来了下一次，等它撤完再换
  let switching = Promise.resolve();
  const stopListening = source.onChange((next) => {
    switching = switching.then(async () => {
      await unregister();
      unregister = register(next);
    });
  });
  return async () => {
    stopListening();
    await switching;
    await unregister();
  };
}
