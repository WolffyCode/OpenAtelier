import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { PlatformCapabilities } from '@openatelier/sdk';
import { createContext, useContext } from 'react';

/**
 * 内核这一半的运行时（需求 0263、0273）：报错、存储、插件表、组件和卡片类型的登记表、组件宿主，和安全模式页管插件用的本机
 * 插件市场（需求 0267）。画布、设置各自另有一份
 * 只含自己要的那几样的（`CanvasRuntime`、`SettingsRuntime`），谁都拿不到整个运行时。
 */
type KernelRuntime = Pick<
  WorkbenchRuntime,
  | 'reportError'
  | 'shellServices'
  | 'windowLayers'
  | 'storage'
  | 'pluginTable'
  | 'cardTypes'
  | 'components'
  | 'shortcuts'
  | 'componentHost'
  | 'pluginMarket'
  | 'appUpdate'
>;

/** 工作台里各处都要用的东西：内核的运行时和平台能力。 */
export interface WorkbenchServices {
  readonly runtime: KernelRuntime;
  readonly platform: PlatformCapabilities;
}

/** 工作台的内核运行时和平台能力。 */
export const WorkbenchContext = createContext<WorkbenchServices | null>(null);

/** 取工作台的内核运行时和平台能力。 */
export function useWorkbench(): WorkbenchServices {
  const services = useContext(WorkbenchContext);
  if (services === null) {
    throw new Error('useWorkbench 只能在 Workbench 里面用');
  }
  return services;
}
