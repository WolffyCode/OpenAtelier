import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { PlatformCapabilities } from '@openatelier/sdk';
import { createContext, useContext } from 'react';

/** 工作台里各处都要用的东西：运行时和平台能力。 */
export interface WorkbenchServices {
  readonly runtime: WorkbenchRuntime;
  readonly platform: PlatformCapabilities;
}

/** 工作台的运行时和平台能力。 */
export const WorkbenchContext = createContext<WorkbenchServices | null>(null);

/** 取工作台的运行时和平台能力。 */
export function useWorkbench(): WorkbenchServices {
  const services = useContext(WorkbenchContext);
  if (services === null) {
    throw new Error('useWorkbench 只能在 Workbench 里面用');
  }
  return services;
}
