import { z } from 'zod';
import { defineService, defineTopic } from './contract.ts';
import { serviceStatusesSchema } from './frames.ts';

/** `openatelier.shell/host` 的 `status` 话题的开场和增量：各服务现在可不可用。每次变化推一份新的整份。 */
export const hostStatusSchema = z.object({ services: serviceStatusesSchema });

/** `openatelier.shell/host` 的 `status` 话题的数据，见 {@link hostStatusSchema}。 */
export type HostStatus = z.output<typeof hostStatusSchema>;

/**
 * host 自己的服务。`status` 话题给出各服务可不可用：`welcome` 里有一份开场时的，之后的变化（比如内部引擎起好了、
 * 崩了）经这个话题推送。
 */
export const hostContract = defineService('openatelier.shell/host', {
  version: '1.0',
  title: { 'zh-CN': '主机信息', en: 'Host info' },
  allow: ['system', 'official', 'personal'],
  methods: {},
  topics: {
    status: defineTopic({
      args: z.object({}),
      snapshot: hostStatusSchema,
      event: hostStatusSchema,
      sequence: 'host',
      describe: '各服务现在可不可用',
    }),
  },
});
