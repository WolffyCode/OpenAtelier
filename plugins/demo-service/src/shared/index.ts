// 演示服务的契约、口子和配置（需求 0243，设计第 13.1 节）：只许声明。使用方 import type 这几样做类型检查，打包时擦掉
import {
  defineConfig,
  defineExtensionPoint,
  defineRpc,
  defineService,
  defineTopic,
  displayTextSchema,
  z,
} from '@openatelier/sdk';

const MAX_ECHO_TEXT = 200;

/** 回声服务 1.0：按说法把字还回去；`ticks` 每秒一个数，序号由演示服务编，用来验换代以后接不接得上。 */
export const echoContract = defineService('openatelier.demo-service/echo', {
  version: '1.0',
  allow: ['system', 'official', 'personal'],
  methods: {
    echo: defineRpc({
      input: z.object({ text: z.string().max(MAX_ECHO_TEXT), greeter: z.string().optional() }),
      output: z.object({
        text: z.string(),
        by: z.string(),
        version: z.string(),
        startedAt: z.string(),
      }),
      risk: 'read',
      describe:
        '按 greeter 从口子 greeters 里挑一种说法，把字还回去；没给就用 plain。by 是挑中的那一条是哪个插件插的',
    }),
  },
  topics: {
    ticks: defineTopic({
      args: z.object({}),
      snapshot: z.object({ n: z.number() }),
      event: z.object({ n: z.number() }),
      sequence: 'source',
      describe: '每秒一个数，序号由演示服务编',
    }),
  },
});

/** 回声服务的契约类型：使用方 `ctx.services.use<EchoContract>(...)` 用。 */
export type EchoContract = typeof echoContract;

/** 「回声的说法」：条目的静态字段是 id 和标题，贡献方运行时登记 `greet`。 */
export const greetersPoint = defineExtensionPoint<
  'openatelier.demo-service/greeters',
  z.ZodObject<{ id: z.ZodString; title: typeof displayTextSchema }>,
  { greet(text: string): string }
>('openatelier.demo-service/greeters', {
  version: '1.0',
  entry: z.object({ id: z.string(), title: displayTextSchema }),
});

/** 「回声的说法」的契约类型。 */
export type GreetersPoint = typeof greetersPoint;

/**
 * 演示服务的配置（主机上的 `config/plugins/openatelier.demo-service.json`）。导出名必须是 `config`：host 只按这个名字登记
 * 插件的配置分类（docs/plugins.md「插件自己的配置」）。「假装这台主机没有回声」开着时，回声服务报这台主机
 * 没这项能力，门面变 `unavailable`；关掉变回 `online`（设计第 5.3 节），验收用它验「没这项能力」和「能变」。
 */
export const config = defineConfig({
  category: 'openatelier.demo-service',
  // 「这台主机有没有回声」是主机自己的事
  scope: 'host',
  version: 1,
  schema: z.object({
    pretendNoEcho: z.boolean().default(false).describe('假装这台主机没有回声（验收用）'),
  }),
});
