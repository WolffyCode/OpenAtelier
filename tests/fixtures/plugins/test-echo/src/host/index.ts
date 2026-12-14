// 回声服务的后台部分（需求 0295；行为照设计第 13.1 节）：启动就跑，提供回声服务，自己往「回声的说法」里插 plain
import { configContract, RemoteError, type CapabilityReport } from '@openatelier/sdk';
import type { HostPluginContext, ProvidedService } from '@openatelier/sdk';
import { config, echoContract, greetersPoint, type GreetersPoint } from '../shared/index.ts';
import { createTicks } from './ticker.ts';

type ConfigContract = typeof configContract;

const PLAIN_GREETER = 'plain';
const HAS_ECHO: CapabilityReport = { available: true };
const NO_ECHO: CapabilityReport = {
  available: false,
  reason: {
    'zh-CN': '回声服务的配置里开了「假装这台主机没有回声」',
    en: 'The echo service is set to pretend this host has no echo',
  },
};

// 能力按配置报：开着「假装没有」就报没这项能力，关掉报有（设计第 5.3 节「能变」）。读不出的配置当没开
function followPretendNoEcho(ctx: HostPluginContext, echo: ProvidedService): void {
  const report = (values: Readonly<Record<string, unknown>>): void => {
    const parsed = config.schema.safeParse(values);
    const isPretending = parsed.success && parsed.data.pretendNoEcho;
    echo.setCapability(isPretending ? NO_ECHO : HAS_ECHO);
  };
  ctx.services.use<ConfigContract>(configContract.name).subscribe(
    'values',
    { category: config.category },
    {
      onOpening: ({ data }) => report(data.values),
      onEvent: (data) => report(data.values),
    },
  );
}

/** 起来时提供回声服务、插上自己的 plain；`startedAt` 是这一代起来的时间，换没换版本一看就知道。 */
export function apply(ctx: HostPluginContext): void {
  const startedAt = new Date().toISOString();
  const greeters = ctx.extensions.read<GreetersPoint>(greetersPoint.name);
  ctx.extensions.contribute<GreetersPoint>(greetersPoint.name, {
    id: PLAIN_GREETER,
    title: { 'zh-CN': '直接说', en: 'Plain' },
    greet: (text) => text,
  });
  const echo = ctx.services.provide(echoContract, {
    methods: {
      echo: async ({ text, greeter }) => {
        const id = greeter ?? PLAIN_GREETER;
        // by 是挑中的那一条是谁插的（设计第 13.1 节）：被个人插件写 takes 顶替了的 plain，就是那个个人插件
        const by = greeters.items().find((item) => item.entry.id === id)?.owner;
        // 只叫醒挑中的那一条的贡献方（设计第 6.1 节）
        const chosen = await greeters.load(id);
        if (chosen === undefined || by === undefined) {
          throw new RemoteError({ code: 'NOT_FOUND', message: `「回声的说法」里没有 ${id}` });
        }
        return { text: chosen.greet(text), by, version: ctx.self.version, startedAt };
      },
    },
    topics: { ticks: createTicks() },
  });
  followPretendNoEcho(ctx, echo);
}
