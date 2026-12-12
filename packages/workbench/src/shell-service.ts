import type { PageContract, PageFacade } from '@openatelier/sdk';
import { useWorkbench } from './workbench-context.ts';

/**
 * 壳子里还没变成插件的几块（画布、浮岛、设置）拿内核页面侧服务的门面（需求 0264）：跟插件经 `ctx.services.use(契约)`
 * 拿到的同形，变成插件时只换这一行。
 */
export function useShellService<Api extends object>(contract: PageContract<Api>): PageFacade<Api> {
  return useWorkbench().runtime.shellServices.kernelFacade(contract);
}
