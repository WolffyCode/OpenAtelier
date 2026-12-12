import type { WorkbenchRuntime } from '@openatelier/client-core';
import { createContext, useContext } from 'react';
import type { KernelRuntime } from '../workbench-context.ts';

/** 设置用的那一半运行时（需求 0263）：设置页和它的页签登记表，加上内核那一半。 */
export type SettingsRuntime = KernelRuntime & Pick<WorkbenchRuntime, 'settings' | 'settingsTabs'>;

/** 工作台里设置用的运行时。 */
export const SettingsRuntimeContext = createContext<SettingsRuntime | null>(null);

/** 取设置用的运行时。 */
export function useSettingsRuntime(): SettingsRuntime {
  const runtime = useContext(SettingsRuntimeContext);
  if (runtime === null) {
    throw new Error('useSettingsRuntime 只能在 Workbench 里面用');
  }
  return runtime;
}
