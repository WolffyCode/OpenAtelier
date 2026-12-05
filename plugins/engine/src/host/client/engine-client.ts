import type { createHostClient } from '@getpaseo/client/node';

/** 引擎的客户端。 */
export type EngineClient = ReturnType<typeof createHostClient>;

/** 我们建的对话都带这个标签；列表、引擎桥只认带它的。 */
export const MANAGED_LABEL = { key: 'openatelier.managed', value: 'true' } as const;
