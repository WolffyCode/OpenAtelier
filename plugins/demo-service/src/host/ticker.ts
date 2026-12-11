import type { Cursor, TopicImplementation, TopicOpening, TopicSink } from '@openatelier/sdk';
import type { EchoContract } from '../shared/index.ts';

type TicksSpec = EchoContract['topics']['ticks'];

const TICK_INTERVAL_MS = 1000;

// 来源只记最新的数，补不了游标之后的那段，一律回整份；原因按带来的游标写
function openingFor(
  cursor: Cursor | undefined,
  position: { readonly epoch: string; readonly seq: number },
): TopicOpening<TicksSpec> {
  const opening: TopicOpening<TicksSpec> = {
    mode: 'snapshot',
    data: { n: position.seq },
    position,
  };
  if (cursor === undefined) {
    return opening;
  }
  return {
    ...opening,
    reason: cursor.epoch === position.epoch ? 'cursor-expired' : 'epoch-changed',
  };
}

/**
 * `ticks` 话题：每秒加一，序号由演示服务自己编（`sequence: 'source'`），epoch 每次起来换一个，所以换了一代以后接不上旧的
 * 游标。有人订才走表，最后一个退订就停，插件停掉时订阅随之撤掉、表也就停了。
 */
export function createTicks(): TopicImplementation<TicksSpec> {
  const epoch = `ticks-${crypto.randomUUID()}`;
  const sinks = new Set<TopicSink<TicksSpec>>();
  let current = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = (): void => {
    current += 1;
    for (const sink of sinks) {
      sink.push({ n: current }, { epoch, seq: current });
    }
  };
  return async (_args, request, sink) => {
    sinks.add(sink);
    timer ??= setInterval(tick, TICK_INTERVAL_MS);
    return {
      opening: openingFor(request.cursor, { epoch, seq: current }),
      dispose: () => {
        sinks.delete(sink);
        if (sinks.size === 0) {
          clearInterval(timer);
          timer = undefined;
        }
      },
    };
  };
}
