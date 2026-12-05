import type { createHostClient } from '@getpaseo/client/node';

/** 引擎的客户端。 */
export type EngineClient = ReturnType<typeof createHostClient>;

/** 我们建的对话都带这个标签（引擎的标签随对话记录存），以后引擎桥按它认出我们的对话。 */
export const MANAGED_LABEL = { key: 'oa.managed', value: 'true' } as const;
