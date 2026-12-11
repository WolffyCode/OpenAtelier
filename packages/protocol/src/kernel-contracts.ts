import { appUpdateContract } from './app-update.ts';
import { configContract } from './config.ts';
import type { ServiceContract } from './contract.ts';
import { hostContract } from './host.ts';
import { pluginsContract } from './plugins.ts';
import { stateContract } from './state.ts';

/**
 * 内核（`openatelier.shell`）提供的服务契约，按服务名查（需求 0252）：插件的服务契约描述来自提供方的产物清单，内核的没有清单，
 * 页面门面核 `allow`、`requiresGesture` 时从这里拿。加内核服务时登记在这里。
 */
export const KERNEL_CONTRACTS: ReadonlyMap<string, ServiceContract> = new Map(
  [appUpdateContract, configContract, hostContract, pluginsContract, stateContract].map(
    (contract) => [contract.name, contract],
  ),
);
