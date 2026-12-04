import * as demoCards from '@openatelier/plugin-demo-cards';
import { createStorageFaults } from './storage/test-storage.ts';

// 开发模式和测试构建才加载的东西：示例卡片、测试钩子、写失败注入器。正式构建里整个去掉

export { installTestHook } from './test-hook.ts';
export { demoCards };

/** 这个页面的写失败注入器：先套在存储外面，再交给测试钩子。 */
export const faults = createStorageFaults();
