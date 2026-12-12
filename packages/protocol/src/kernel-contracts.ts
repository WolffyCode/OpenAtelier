import { appUpdateContract } from './app-update.ts';
import { configContract } from './config.ts';
import type { ServiceContract } from './contract.ts';
import type { DisplayText } from './display-text.ts';
import { hostContract } from './host.ts';
import { pluginsContract } from './plugins.ts';
import { stateContract } from './state.ts';

/** 内核的服务契约：比插件的多一样必须有的 `title`（内核的服务没有产物清单，确认卡上的名字从这里取）。 */
type KernelContract = ServiceContract & { readonly title: DisplayText };

// 登记进来的每个内核契约都要写 title：在这里核一次，用的一方拿到的类型上 title 就是必有的
function titled(contract: ServiceContract): KernelContract {
  const { title } = contract;
  if (title === undefined) {
    throw new Error(`内核的服务 ${contract.name} 要写 title：确认卡上给人看的名字`);
  }
  return { ...contract, title };
}

/**
 * 内核（`openatelier.shell`）提供的服务契约，按服务名查（需求 0252）：插件的服务契约描述来自提供方的产物清单，内核的没有清单，
 * 页面门面核 `allow`、`requiresGesture`，确认卡写服务的名字时从这里拿。加内核服务时登记在这里。
 */
export const KERNEL_CONTRACTS: ReadonlyMap<string, KernelContract> = new Map(
  [appUpdateContract, configContract, hostContract, pluginsContract, stateContract].map(
    (contract) => [contract.name, titled(contract)],
  ),
);
