import { appUpdateContract } from './app-update.ts';
import { configContract } from './config.ts';
import type { ServiceContract, ServiceContractRules } from './contract.ts';
import type { DisplayText } from './display-text.ts';
import type { UiRole } from './plugin-kinds.ts';
import { hostContract } from './host.ts';
import { pluginsContract } from './plugins.ts';
import { SHELL_PAGE_CONTRACTS } from './shell-page-contracts.ts';
import { stateContract } from './state.ts';

/**
 * 服务跑在哪一侧（需求 0264）：`host` 在主机上，跨进程调、每次带 `hostId`，契约每个方法写 zod；`page` 在页面上，跟使用方
 * 同一页、同步调，契约只有规则，接口类型由 `@openatelier/ui` 配上。
 */
export type ContractSide = 'host' | 'page';

/**
 * 内核的服务契约在核调用方、写确认卡时要的那部分：规则，加上给人看的名字（内核的服务没有产物清单，确认卡上的名字从这里取）、
 * 跑在哪一侧；标了 `role` 的是角色契约，内核不提供、由担这个角色（`role` 写的角色名）的系统插件提供（需求 0264、0265）。
 */
export interface KernelContractRules extends ServiceContractRules {
  readonly title: DisplayText;
  readonly side: ContractSide;
  readonly role?: UiRole;
}

// 主机侧的内核契约是带 zod 的整份契约；登记进来的每个都要写 title：在这里核一次，用的一方拿到的类型上 title 就是必有的
function hostSide(contract: ServiceContract): KernelContractRules {
  const { title } = contract;
  if (title === undefined) {
    throw new Error(`内核的服务 ${contract.name} 要写 title：确认卡上给人看的名字`);
  }
  return { ...contract, title, side: 'host' };
}

/**
 * 把内核契约建成按服务名查的表，建的时候核两条（需求 0264）：页面侧和主机侧不许同名，同一个名字两侧各有一份，门面不知道该往
 * 哪一侧发；页面侧的必须显式写 `allow`，页面侧服务跟壳子在同一页，谁能用要写在契约上，不能落到「不写就是谁都能用」。
 * @throws 同名、页面侧没写 `allow` 时
 */
export function kernelContractTable(
  contracts: readonly KernelContractRules[],
): ReadonlyMap<string, KernelContractRules> {
  const table = new Map<string, KernelContractRules>();
  for (const contract of contracts) {
    if (table.has(contract.name)) {
      throw new Error(`内核的服务 ${contract.name} 登记了两次：页面侧和主机侧不许同名`);
    }
    if (contract.side === 'page' && contract.allow === undefined) {
      throw new Error(`内核页面侧的服务 ${contract.name} 要显式写 allow`);
    }
    table.set(contract.name, contract);
  }
  return table;
}

/**
 * 内核（`openatelier.shell`）的服务契约，按服务名查（需求 0252、0264）：插件的服务契约描述来自提供方的产物清单，内核的没有清单，
 * 页面门面核 `allow`、`requiresGesture`，装插件时核依赖，确认卡写服务的名字时从这里拿。加内核服务时登记在这里。
 */
export const KERNEL_CONTRACTS: ReadonlyMap<string, KernelContractRules> = kernelContractTable([
  ...[appUpdateContract, configContract, hostContract, pluginsContract, stateContract].map(
    hostSide,
  ),
  ...SHELL_PAGE_CONTRACTS,
]);
