// 一个插件的后台部分（需求 0107、0250）：出错只坏它自己、按退避重起、30 秒没起好算失败、连着 3 次交给触发器、旧写法的入口
// 等服务。插件服务怎么从版本目录 import 它见 plugin-service.test.ts
import type { PluginDiagnostic } from '@openatelier/sdk';
import { Context as CordisContext, type Fiber } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { RecordingTimers } from '../testing/recording-timers.ts';
import { HostLoader } from './host-loader.ts';

const FIRST_RETRY_MS = 1000;
const SECOND_RETRY_MS = 2000;
const STABLE_RUN_MS = 60_000;
const START_TIMEOUT_MS = 30_000;

const loaders: HostLoader[] = [];
afterEach(async () => {
  for (const loader of loaders.splice(0)) {
    await loader.unload();
  }
});

function loaderOf(load: () => Promise<unknown>) {
  const root = new CordisContext();
  const timers = new RecordingTimers();
  const failures: PluginDiagnostic[] = [];
  const starts: number[] = [];
  const loader = new HostLoader({
    id: 'alice.loader',
    scope: root,
    load,
    timers,
    logger: root.logger('plugins'),
    onChange: () => undefined,
    onStarted: () => starts.push(Date.now()),
    onFailed: (problem) => failures.push(problem),
  });
  loaders.push(loader);
  // 插件服务的做法：cordis 报 fiber 状态变了（要的服务来了、走了）就交给它自己重新认
  root.on('internal/status', (_fiber: Fiber) => loader.refresh());
  return { root, timers, loader, failures, starts };
}

function loaderOfModule(module: unknown) {
  return loaderOf(() => Promise.resolve(module));
}

describe('起好', () => {
  test('第 2 版的入口只导出 apply：起好回 started，再 load 马上回 started、不再 apply', async () => {
    const apply = vi.fn<() => void>();
    const { loader } = loaderOfModule({ apply });
    await expect(loader.load()).resolves.toEqual({ kind: 'started' });
    expect(loader.snapshot().phase).toBe('running');
    await expect(loader.load()).resolves.toEqual({ kind: 'started' });
    expect(apply).toHaveBeenCalledOnce();
  });

  test('在起的时候再 load：等同一个结果，只 import 一次', async () => {
    const imported = Promise.withResolvers<unknown>();
    const load = vi.fn<() => Promise<unknown>>(() => imported.promise);
    const { loader } = loaderOf(load);
    const first = loader.load();
    const second = loader.load();
    imported.resolve({ apply: () => undefined });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { kind: 'started' },
      { kind: 'started' },
    ]);
    expect(load).toHaveBeenCalledOnce();
  });

  test('还没结果就停掉：等着的回 stopped', async () => {
    const { loader } = loaderOf(() => new Promise<never>(() => undefined));
    const pending = loader.load();
    await loader.unload();
    await expect(pending).resolves.toEqual({ kind: 'stopped' });
  });
});

describe('出错只坏它自己', () => {
  test('apply 抛错：这一次就回 failed、不等重起（启动不被拖慢）；1 秒、2 秒后重起，连着 3 次失败才交给 onFailed，之后不再起', async () => {
    let attempts = 0;
    const { loader, timers, failures } = loaderOfModule({
      apply() {
        attempts += 1;
        throw new Error(`第 ${String(attempts)} 次起不来`);
      },
    });
    const first = { code: 'apply-failed', params: { message: '第 1 次起不来' } };
    await expect(loader.load()).resolves.toEqual({ kind: 'failed', problem: first });
    expect(loader.snapshot()).toMatchObject({ phase: 'failed', failures: 1 });
    // 在等重起时再要：回这一次的诊断，不另起
    await expect(loader.load()).resolves.toEqual({ kind: 'failed', problem: first });
    expect(failures).toEqual([]);
    timers.fire(FIRST_RETRY_MS);
    await vi.waitFor(() => expect(loader.snapshot().failures).toBe(2));
    timers.fire(SECOND_RETRY_MS);
    const third = { code: 'apply-failed', params: { message: '第 3 次起不来' } };
    await vi.waitFor(() => expect(failures).toEqual([third]));
    await expect(loader.load()).resolves.toEqual({ kind: 'failed', problem: third });
    expect(attempts).toBe(3);
  });

  test('异步的 apply 失败也算', async () => {
    const { loader } = loaderOfModule({
      async apply() {
        await Promise.resolve();
        throw new Error('晚一点才失败');
      },
    });
    void loader.load();
    await vi.waitFor(() =>
      expect(loader.snapshot()).toMatchObject({
        phase: 'failed',
        diagnostics: [{ code: 'apply-failed', params: { message: '晚一点才失败' } }],
      }),
    );
  });

  test('模块没导出 apply、inject 写错：load-failed', async () => {
    for (const module of [{ name: 'x' }, { inject: 3, apply: () => undefined }]) {
      const { loader } = loaderOfModule(module);
      void loader.load();
      await vi.waitFor(() =>
        expect(loader.snapshot()).toMatchObject({
          phase: 'failed',
          diagnostics: [{ code: 'load-failed' }],
        }),
      );
    }
  });

  test('import 加 apply 30 秒没完：start-timeout，算一次失败；迟到的 import 不再起', async () => {
    const imported = Promise.withResolvers<unknown>();
    const apply = vi.fn<() => void>();
    const { loader, timers } = loaderOf(() => imported.promise);
    void loader.load();
    await vi.waitFor(() => expect(timers.delays()).toContain(START_TIMEOUT_MS));
    timers.fire(START_TIMEOUT_MS);
    await vi.waitFor(() =>
      expect(loader.snapshot()).toMatchObject({
        phase: 'failed',
        failures: 1,
        diagnostics: [{ code: 'start-timeout', params: { seconds: 30 } }],
      }),
    );
    imported.resolve({ apply });
    await imported.promise;
    await new Promise((resolve) => setImmediate(resolve));
    expect(apply).not.toHaveBeenCalled();
  });

  test('退避重起起好了报 onStarted；起好跑满一分钟失败次数清零；停掉再起从头算', async () => {
    let shouldFail = true;
    const { loader, timers, starts } = loaderOfModule({
      apply() {
        if (shouldFail) {
          throw new Error('还没好');
        }
      },
    });
    await expect(loader.load()).resolves.toMatchObject({ kind: 'failed' });
    shouldFail = false;
    timers.fire(FIRST_RETRY_MS);
    await vi.waitFor(() => expect(loader.snapshot().phase).toBe('running'));
    expect(starts).toHaveLength(1);
    expect(loader.snapshot().failures).toBe(1);
    timers.fire(STABLE_RUN_MS);
    expect(loader.snapshot().failures).toBe(0);
    await loader.unload();
    shouldFail = true;
    await expect(loader.load()).resolves.toMatchObject({ kind: 'failed' });
    expect(loader.snapshot()).toMatchObject({ phase: 'failed', failures: 1 });
  });
});

describe('旧写法的入口等服务（测试夹具还在用，K6 删）', () => {
  test('inject 了现在没人提供的服务：waiting，算起好，写明缺哪些', async () => {
    const { loader } = loaderOfModule({
      inject: ['remote', 'filePicker'],
      apply: () => undefined,
    });
    await expect(loader.load()).resolves.toEqual({ kind: 'started' });
    expect(loader.snapshot()).toMatchObject({
      phase: 'waiting',
      diagnostics: [{ code: 'waiting-for-service', params: { services: 'remote, filePicker' } }],
    });
  });

  test('要的服务后来有了，自动起好', async () => {
    const apply = vi.fn<() => void>();
    const { loader, root } = loaderOfModule({ inject: ['filePicker'], apply });
    await loader.load();
    expect(loader.snapshot().phase).toBe('waiting');
    root.provide('filePicker', { register: () => () => undefined, pick: () => undefined });
    await vi.waitFor(() => expect(loader.snapshot().phase).toBe('running'));
    expect(apply).toHaveBeenCalledOnce();
  });
});
