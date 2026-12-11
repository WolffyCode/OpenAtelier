// 一个插件的后台部分（需求 0107）：出错只坏它自己、按退避重起、等服务、入口形状不对。插件服务怎么从版本目录 import 它见
// plugin-service.test.ts
import { Context as CordisContext, type Fiber } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { HostHalf } from './host-half.ts';
import { RecordingTimers } from './testing/recording-timers.ts';

const FIRST_RETRY_MS = 1000;
const SECOND_RETRY_MS = 2000;
const STABLE_RUN_MS = 60_000;

const halves: HostHalf[] = [];
afterEach(async () => {
  for (const half of halves.splice(0)) {
    await half.stop();
  }
});

async function started(module: unknown) {
  const root = new CordisContext();
  const timers = new RecordingTimers();
  const half = new HostHalf({
    id: 'alice.half',
    scope: root,
    load: () => Promise.resolve(module),
    timers,
    logger: root.logger('plugins'),
    onChange: () => undefined,
  });
  halves.push(half);
  // 插件服务的做法：cordis 报 fiber 状态变了（要的服务来了、走了）就交给它自己重新认
  root.on('internal/status', (_fiber: Fiber) => half.refresh());
  await half.start();
  return { root, timers, half };
}

describe('出错只坏它自己', () => {
  test('apply 抛错：failed、带原始错误；1 秒、2 秒后重起，连着 3 次失败就停下', async () => {
    let attempts = 0;
    const { half, timers } = await started({
      inject: [],
      apply() {
        attempts += 1;
        throw new Error(`第 ${String(attempts)} 次起不来`);
      },
    });
    expect(half.snapshot()).toMatchObject({
      phase: 'failed',
      failures: 1,
      diagnostics: [{ code: 'apply-failed', params: { message: '第 1 次起不来' } }],
    });
    timers.fire(FIRST_RETRY_MS);
    await vi.waitFor(() => expect(half.snapshot().failures).toBe(2));
    timers.fire(SECOND_RETRY_MS);
    await vi.waitFor(() => expect(half.snapshot().failures).toBe(3));
    expect(timers.delays()).toEqual([]);
    expect(attempts).toBe(3);
  });

  test('异步的 apply 失败也算', async () => {
    const { half } = await started({
      inject: [],
      async apply() {
        await Promise.resolve();
        throw new Error('晚一点才失败');
      },
    });
    expect(half.snapshot()).toMatchObject({
      phase: 'failed',
      diagnostics: [{ code: 'apply-failed', params: { message: '晚一点才失败' } }],
    });
  });

  test('模块不是 inject + apply 的样子：load-failed', async () => {
    const { half } = await started({ name: 'x' });
    expect(half.snapshot()).toMatchObject({
      phase: 'failed',
      diagnostics: [{ code: 'load-failed' }],
    });
  });

  test('重新加载：失败次数清零、再起；起好跑满一分钟失败次数清零', async () => {
    let shouldFail = true;
    const { half, timers } = await started({
      inject: [],
      apply() {
        if (shouldFail) {
          throw new Error('还没好');
        }
      },
    });
    expect(half.snapshot().failures).toBe(1);
    shouldFail = false;
    timers.fire(FIRST_RETRY_MS);
    await vi.waitFor(() => expect(half.snapshot().phase).toBe('running'));
    expect(half.snapshot().failures).toBe(1);
    timers.fire(STABLE_RUN_MS);
    expect(half.snapshot().failures).toBe(0);
    shouldFail = true;
    await half.reload();
    expect(half.snapshot()).toMatchObject({ phase: 'failed', failures: 1 });
  });
});

describe('等服务', () => {
  test('要了本机没有的服务：waiting，写明缺哪个；表里有、现在没人提供的也写明', async () => {
    const { half } = await started({
      inject: ['remote', 'fromTheFuture', 'filePicker'],
      apply: () => undefined,
    });
    expect(half.snapshot()).toMatchObject({
      phase: 'waiting',
      diagnostics: [
        { code: 'missing-service', params: { service: 'fromTheFuture' } },
        { code: 'waiting-for-service', params: { services: 'remote, filePicker' } },
      ],
    });
  });

  test('要的服务后来有了，自动起好', async () => {
    const apply = vi.fn<() => void>();
    const { half, root } = await started({ inject: ['filePicker'], apply });
    expect(half.snapshot().phase).toBe('waiting');
    root.provide('filePicker', { register: () => () => undefined, pick: () => undefined });
    await vi.waitFor(() => expect(half.snapshot().phase).toBe('running'));
    expect(apply).toHaveBeenCalledOnce();
  });
});
