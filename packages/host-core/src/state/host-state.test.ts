import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { clientIdSchema, RemoteError, stateContract, wireName } from '@openatelier/protocol';
import {
  createCancellation,
  defineState,
  z,
  type Context,
  type PluginCaller,
} from '@openatelier/sdk';
import { Context as CordisContext, Logger, type Exporter, type Fiber } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { RemoteHub } from '../remote/remote-hub.ts';
import { HostStateService, type HostStateOptions } from './host-state.ts';
import { STATE_FILES, type StateFiles } from './state-files.ts';
import { provideStateService } from './state-service.ts';

const PLUGIN = 'alice.stateful';
const PERMISSION_DENIED = expect.objectContaining({ code: 'PERMISSION_DENIED' });
const NOT_FOUND = expect.objectContaining({ code: 'NOT_FOUND' });
const LOCKED = 0o000;
const READABLE = 0o600;
const WRITE_DELAY_MS = 20;
// 订几次没登记的状态，看撤销监听里会不会留下东西
const REFUSED_SUBSCRIPTIONS = 5;
const NO_RESETS = 0;

const count = defineState({ name: 'count', version: 1, schema: z.number().int().default(0) });
const recent = defineState({ name: 'recent', version: 1, schema: z.array(z.string()).default([]) });

/** 一套状态服务和一个用它的「插件」；`ownerOf` 只认名字是插件 id 的那个 fiber。 */
interface Harness {
  readonly home: string;
  /** 这个插件的 count 在盘上的文件。 */
  readonly file: string;
  readonly root: CordisContext;
  readonly state: HostStateService;
  /** 插件的上下文。 */
  readonly ctx: Context;
  /** 状态服务记的警告。 */
  readonly warnings: string[];
  /** 状态服务记的错误。 */
  readonly errors: string[];
}

/** 订着 `changes` 的一份记录：开场、之后的增量、被 reset 了几次、被拒时的错误。 */
interface ChangesWatch {
  readonly opening: unknown;
  readonly events: readonly unknown[];
  readonly resets: number;
  readonly closed: RemoteError | undefined;
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup();
  }
});

async function setup(options: Partial<HostStateOptions> = {}): Promise<Harness> {
  const home = await mkdtemp(join(tmpdir(), 'openatelier-state-'));
  const root = new CordisContext();
  const warnings: string[] = [];
  const errors: string[] = [];
  const logExporter: Exporter = { colors: false, export: () => undefined };
  root.logger.exporter({
    export: (message) => {
      if (message.type === 'warn') {
        warnings.push(String(message.args.at(-1)));
      }
      if (message.type === 'error') {
        // 跟写日志文件同一个排版：多出来的对象参数会被转成 JSON，错误原文要靠文字带出来
        errors.push(Logger.format(logExporter, message));
      }
    },
  });
  const state = new HostStateService(root, {
    home,
    ownerOf: (fiber) =>
      fiber.name === PLUGIN ? { id: PLUGIN, kind: 'personal' as const } : undefined,
    ...options,
  });
  const seen = Promise.withResolvers<Context>();
  root.plugin({
    name: PLUGIN,
    inject: ['state'],
    apply: (ctx: Context) => {
      seen.resolve(ctx);
    },
  });
  const ctx = await seen.promise;
  cleanups.push(async () => {
    await state.close();
    await rm(home, { recursive: true, force: true });
  });
  return {
    home,
    file: join(home, 'state', PLUGIN, 'count.json'),
    root,
    state,
    ctx,
    warnings,
    errors,
  };
}

/** 跟手改文件一样先把一份摆进去：所在的目录没有就建。 */
async function seedFile(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function readCountFile(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

/** 写得慢的文件：用来造「还有改动排着没写完」。 */
function slowFiles(): StateFiles {
  return {
    read: (path) => STATE_FILES.read(path),
    write: async (path, text, warn) => {
      await new Promise((resolve) => setTimeout(resolve, WRITE_DELAY_MS));
      await STATE_FILES.write(path, text, warn);
    },
  };
}

/** 成功给回的出参，失败给抛出来的那个错误。 */
async function outcomeOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    (value) => value,
    (error: unknown) => error,
  );
}

// 不走帧，直接调 hub 上登记的实现：入参出参的校验在协议那一层，这里只看实现的做法。给了 `caller` 就像后台插件在进程内调
function peerOf(state: HostStateService, caller?: PluginCaller) {
  const hub = new RemoteHub();
  provideStateService(hub, state);
  const call = (method: 'get' | 'update', input: unknown): Promise<unknown> => {
    const target = hub.findMethod(wireName(stateContract, method));
    if (target === undefined) {
      throw new Error(`没有 ${stateContract.name} 的 ${method}`);
    }
    return target.implementation(target.spec.input.parse(input), {
      clientId: clientIdSchema.parse('client-1'),
      signal: createCancellation().signal,
      ...(caller === undefined ? {} : { caller }),
    });
  };
  const watch = async (plugin: string, name: string): Promise<ChangesWatch> => {
    const target = hub.findTopic('openatelier.shell/state.changes');
    if (target === undefined) {
      throw new Error('没有 state.changes');
    }
    const events: unknown[] = [];
    let closed: RemoteError | undefined;
    let resets = 0;
    const sink = {
      push: (event: unknown) => {
        events.push(event);
      },
      refresh: (event: unknown) => {
        events.push(event);
      },
      reset: () => {
        resets += 1;
      },
    };
    const subscription = await target
      .implementation(
        { plugin, name },
        { cursor: undefined, ...(caller === undefined ? {} : { caller }) },
        sink,
      )
      .catch((error: RemoteError) => {
        closed = error;
        return undefined;
      });
    const opening = subscription?.opening.data;
    return {
      opening,
      events,
      get resets() {
        return resets;
      },
      get closed() {
        return closed;
      },
    };
  };
  return { call, watch };
}

describe('认调用方', () => {
  test('认不出的（核心代码）读不了、改不了：PERMISSION_DENIED', async () => {
    const { root } = await setup();
    expect(() => root.state.get(count)).toThrow(PERMISSION_DENIED);
    expect(() => root.state.watch(count, () => undefined)).toThrow(PERMISSION_DENIED);
    await expect(root.state.update(count, (value) => value)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  test('同一个状态名拿来版本不同的另一份声明：NOT_FOUND，不读不写', async () => {
    const { ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    const differentVersion = defineState({
      name: count.name,
      version: count.version + 1,
      schema: count.schema,
    });
    expect(() => ctx.state.get(differentVersion)).toThrow(NOT_FOUND);
    expect(() => ctx.state.watch(differentVersion, () => undefined)).toThrow(NOT_FOUND);
    const outcome: unknown = await ctx.state
      .update(differentVersion, (value) => value)
      .then(undefined, (error: unknown) => error);
    expect(outcome).toMatchObject({ code: 'NOT_FOUND' });
    // 登记的那一份照常用
    expect(ctx.state.get(count)).toBe(0);
  });

  test('重新执行一遍同样写法的声明（规则是新的对象、版本不变，比如热重载以后）：照常用，读的是同一份', async () => {
    const { ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    await ctx.state.update(count, (value) => value + 3);
    // 模块重新执行时规则是重新建出来的，不会还是原来那个对象
    const reloaded = defineState({
      name: 'count',
      version: 1,
      schema: z.number().int().default(0),
    });
    expect(reloaded.schema).not.toBe(count.schema);

    expect(ctx.state.get(reloaded)).toBe(3);
    expect(ctx.state.get(reloaded)).toBe(ctx.state.get(count));
    expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 3, revision: 1 });
  });

  test('没登记的状态（插件没声明这个名字、不是这个插件）NOT_FOUND', async () => {
    const { ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    expect(() => ctx.state.get(recent)).toThrow(NOT_FOUND);
    expect(() => ctx.state.watch(recent, () => undefined)).toThrow(NOT_FOUND);
    await expect(ctx.state.update(recent, (value) => value)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(() => state.entry(PLUGIN, 'recent')).toThrow(NOT_FOUND);
    expect(() => state.entry('bob.other', 'count')).toThrow(NOT_FOUND);
  });
});

describe('读写', () => {
  test('登记时读文件；update 整份换、revision 加一；撤销后再登记（像 host 重启）读得回', async () => {
    const { file, ctx, state } = await setup();
    await seedFile(file, JSON.stringify({ version: 1, revision: 4, value: 7 }));
    const unregister = await state.register(PLUGIN, [count]);

    expect(ctx.state.get(count)).toBe(7);
    expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 7, revision: 4 });
    await ctx.state.update(count, (current) => current + 1);
    expect(ctx.state.get(count)).toBe(8);
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 5, value: 8 });

    await unregister();
    await state.register(PLUGIN, [count]);
    expect(ctx.state.get(count)).toBe(8);
  });

  test('不盯外部的改动：读进内存以后文件被手改了也不管，下一次写整份盖掉', async () => {
    const { file, ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    await ctx.state.update(count, (current) => current + 2);
    await seedFile(file, '别人改的');
    expect(ctx.state.get(count)).toBe(2);
    await ctx.state.update(count, (current) => current + 1);
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 2, value: 3 });
  });

  test('没存过：默认值、revision 是 0，不建文件、不记日志；第一次写成功就是第 1 次', async () => {
    const { file, ctx, state, warnings } = await setup();
    await state.register(PLUGIN, [count]);
    expect(ctx.state.get(count)).toBe(0);
    expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 0, revision: 0 });
    expect(warnings).toEqual([]);
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await ctx.state.update(count, (current) => current + 3);
    expect(await readFile(file, 'utf8')).toBe(
      '{\n  "version": 1,\n  "revision": 1,\n  "value": 3\n}\n',
    );
  });

  const UNREADABLE: readonly {
    readonly why: string;
    readonly text: string;
    readonly revision: number;
    readonly isWarned: boolean;
  }[] = [
    { why: '不是合法的 JSON', text: '{ "version": 1,', revision: 0, isWarned: true },
    {
      why: '不是一份状态（少了 revision）',
      text: '{ "version": 1, "value": 7 }',
      revision: 0,
      isWarned: true,
    },
    {
      why: 'revision 不是非负整数',
      text: '{ "version": 1, "revision": -3, "value": 7 }',
      revision: 0,
      isWarned: true,
    },
    {
      why: '版本跟声明不一样',
      text: '{ "version": 2, "revision": 6, "value": 7 }',
      revision: 6,
      isWarned: true,
    },
    {
      why: '值不合声明',
      text: '{ "version": 1, "revision": 6, "value": "bad" }',
      revision: 6,
      isWarned: true,
    },
    { why: '空文件（没存过）', text: '', revision: 0, isWarned: false },
  ];

  test.each(UNREADABLE)(
    '$why：用默认值、revision 当 $revision，文件不动，下一次写从它往上加',
    async ({ text, revision, isWarned }) => {
      const { file, ctx, state, warnings } = await setup();
      await seedFile(file, text);
      await state.register(PLUGIN, [count]);
      expect(ctx.state.get(count)).toBe(0);
      expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 0, revision });
      expect(warnings).toHaveLength(isWarned ? 1 : 0);
      expect(await readFile(file, 'utf8')).toBe(text);
      await ctx.state.update(count, () => 1);
      expect(await readCountFile(file)).toEqual({ version: 1, revision: revision + 1, value: 1 });
    },
  );

  test('文件读不了（没权限）：也当读不懂，用默认值、revision 当 0、记日志', async () => {
    const { file, ctx, state, warnings } = await setup();
    await seedFile(file, '{ "version": 1, "revision": 2, "value": 7 }');
    await chmod(file, LOCKED);
    await state.register(PLUGIN, [count]);
    expect(ctx.state.get(count)).toBe(0);
    expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 0, revision: 0 });
    expect(warnings).toHaveLength(1);
    await chmod(file, READABLE);
  });

  test('值没变时 get 每次给同一个冻结的对象；变了才是新的', async () => {
    const { ctx, state } = await setup();
    await state.register(PLUGIN, [recent]);
    const first = ctx.state.get(recent);
    expect(first).toEqual([]);
    expect(ctx.state.get(recent)).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    await ctx.state.update(recent, (folders) => [...folders, 'a']);
    const second = ctx.state.get(recent);
    expect(second).toEqual(['a']);
    expect(second).not.toBe(first);
    expect(ctx.state.get(recent)).toBe(second);
  });

  test('updater 交回的值不合声明：INVALID_INPUT，不落盘、不通知、revision 不动', async () => {
    const { file, ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    const listener = vi.fn<() => void>();
    ctx.state.watch(count, listener);
    const wrong = [() => 'bad', () => 1.5, () => undefined];
    for (const updater of wrong) {
      // @ts-expect-error 故意交回不合声明的值
      const update = ctx.state.update(count, updater);
      await expect(update).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(listener).not.toHaveBeenCalled();
    expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 0, revision: 0 });
  });

  test('写不了（没权限）：错误交给调用方，内存里的值不变、不通知', async () => {
    const files: StateFiles = {
      read: (path) => STATE_FILES.read(path),
      write: async () => {
        throw Object.assign(new Error('不让写'), { code: 'EACCES' });
      },
    };
    const { ctx, state } = await setup({ files });
    await state.register(PLUGIN, [count]);
    const listener = vi.fn<() => void>();
    ctx.state.watch(count, listener);
    const update = ctx.state.update(count, (current) => current + 1);
    await expect(update).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(update).rejects.toBeInstanceOf(RemoteError);
    expect(ctx.state.get(count)).toBe(0);
    expect(listener).not.toHaveBeenCalled();
  });

  test('同一个状态的写排成一队：一起发来的几次改动按先后都留得住', async () => {
    const { file, ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    await Promise.all([
      ctx.state.update(count, (current) => current + 1),
      ctx.state.update(count, (current) => current + 10),
      ctx.state.update(count, (current) => current * 2),
    ]);
    expect(ctx.state.get(count)).toBe(22);
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 3, value: 22 });
  });
});

describe('watch', () => {
  test('改了通知；手动取消以后不通知；取消函数调多次没事', async () => {
    const { ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    const listener = vi.fn<() => void>();
    const cancel = ctx.state.watch(count, listener);
    await ctx.state.update(count, (current) => current + 1);
    expect(listener).toHaveBeenCalledTimes(1);
    cancel();
    cancel();
    await ctx.state.update(count, (current) => current + 1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('调用方的 fiber 撤了自动取消；撤了以后再调取消函数也没事', async () => {
    const { ctx, state } = await setup();
    await state.register(PLUGIN, [count]);
    const onCount = vi.fn<() => void>();
    const seen = Promise.withResolvers<{ cancel: () => void; fiber: Fiber }>();
    const child = ctx.plugin({
      apply(childCtx: Context) {
        seen.resolve({ cancel: childCtx.state.watch(count, onCount), fiber: childCtx.fiber });
      },
    });
    const watching = await seen.promise;
    await child;
    await ctx.state.update(count, (current) => current + 1);
    expect(onCount).toHaveBeenCalledTimes(1);
    await watching.fiber.dispose();
    await ctx.state.update(count, (current) => current + 1);
    expect(onCount).toHaveBeenCalledTimes(1);
    watching.cancel();
  });
});

describe('登记和撤销', () => {
  test('登记时再查一遍插件 id 和状态名：写法不对的拒绝，不建目录、不写文件', async () => {
    const { home, state } = await setup();
    await expect(state.register('../escaped', [count])).rejects.toThrow('插件 id');
    const escaped = { ...count, name: '../../escaped' };
    await expect(state.register(PLUGIN, [escaped])).rejects.toThrow('状态名');
    expect(await readdir(home)).toEqual([]);
  });

  test('同一个插件的状态登记两次抛错；撤销可以调多次，文件留着', async () => {
    const { file, state } = await setup();
    const unregister = await state.register(PLUGIN, [count]);
    await expect(state.register(PLUGIN, [count])).rejects.toThrow('已经登记');
    await seedFile(file, '{ "version": 1, "revision": 1, "value": 5 }');
    await unregister();
    await unregister();
    expect(() => state.entry(PLUGIN, 'count')).toThrow(NOT_FOUND);
    await state.register(PLUGIN, [count]);
    expect(state.entry(PLUGIN, 'count').snapshot()).toEqual({ value: 5, revision: 1 });
  });

  test('撤销：通知 changes 的订阅方，等排着的写做完', async () => {
    const { file, ctx, state } = await setup({ files: slowFiles() });
    const unregister = await state.register(PLUGIN, [count]);
    const removed = vi.fn<(pluginId: string, name: string) => void>();
    const stopRemoved = state.onRemoved(removed);
    const writing = ctx.state.update(count, (current) => current + 4);
    const unregistering = unregister();
    expect(() => state.entry(PLUGIN, 'count')).toThrow(NOT_FOUND);
    await Promise.all([writing, unregistering]);
    expect(removed).toHaveBeenCalledWith(PLUGIN, 'count');
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 1, value: 4 });
    stopRemoved();
  });

  test('close：等排着的写做完，之后不再收登记', async () => {
    const { file, ctx, state } = await setup({ files: slowFiles() });
    await state.register(PLUGIN, [count]);
    const writing = ctx.state.update(count, (current) => current + 9);
    await state.close();
    await writing;
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 1, value: 9 });
    await expect(state.register(PLUGIN, [recent])).rejects.toThrow('已经关了');
  });
});

describe('协议服务', () => {
  test('get、update 按插件 id 和状态名找：没登记的 NOT_FOUND', async () => {
    const { state } = await setup();
    await state.register(PLUGIN, [count]);
    const peer = peerOf(state);
    const missing = { plugin: 'bob.other', name: 'count' };
    expect(await outcomeOf(peer.call('get', missing))).toMatchObject({ code: 'NOT_FOUND' });
    expect(
      await outcomeOf(peer.call('update', { ...missing, value: 1, expectedRevision: 0 })),
    ).toMatchObject({ code: 'NOT_FOUND' });
    const watch = await peer.watch('bob.other', 'count');
    expect(watch.opening).toBeUndefined();
    expect(watch.closed).toMatchObject({ code: 'NOT_FOUND' });
  });

  test('后台插件在进程内调（壳子填了调用方）：只能动自己的状态，入参里自报别的插件 id 的 PERMISSION_DENIED（0252 一审 M4）', async () => {
    const { state } = await setup();
    await state.register(PLUGIN, [count]);
    const stranger = peerOf(state, { id: 'bob.other', kind: 'personal' });
    const ref = { plugin: PLUGIN, name: 'count' };
    expect(await outcomeOf(stranger.call('get', ref))).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(
      await outcomeOf(stranger.call('update', { ...ref, value: 1, expectedRevision: 0 })),
    ).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect((await stranger.watch(PLUGIN, 'count')).closed).toMatchObject({
      code: 'PERMISSION_DENIED',
    });

    const owner = peerOf(state, { id: PLUGIN, kind: 'personal' });
    expect(await owner.call('get', ref)).toEqual({ value: 0, revision: 0 });
  });

  test('update 带 expectedRevision：对不上回 CONFLICT、什么都不写；对得上就写、回新的 revision', async () => {
    const { file, state } = await setup();
    await state.register(PLUGIN, [count]);
    const peer = peerOf(state);
    const ref = { plugin: PLUGIN, name: 'count' };
    expect(await outcomeOf(peer.call('update', { ...ref, value: 5, expectedRevision: 0 }))).toEqual(
      { revision: 1 },
    );
    expect(
      await outcomeOf(peer.call('update', { ...ref, value: 6, expectedRevision: 0 })),
    ).toMatchObject({ code: 'CONFLICT' });
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 1, value: 5 });
    expect(await outcomeOf(peer.call('update', { ...ref, value: 6, expectedRevision: 1 }))).toEqual(
      { revision: 2 },
    );
    expect(await peer.call('get', ref)).toEqual({ value: 6, revision: 2 });
  });

  test('changes 订一个没登记的状态被拒：不在撤销监听里留下东西', async () => {
    const { state } = await setup();
    const peer = peerOf(state);
    const refused = await Promise.all(
      [...Array(REFUSED_SUBSCRIPTIONS)].map(() => peer.watch(PLUGIN, 'count')),
    );
    for (const watch of refused) {
      expect(watch.closed).toMatchObject({ code: 'NOT_FOUND' });
    }
    // 之后这份状态登记了又撤销：被拒的那些订阅不该再被碰到
    const unregister = await state.register(PLUGIN, [count]);
    await unregister();
    expect(refused.map((watch) => watch.resets)).toEqual(
      [...Array(REFUSED_SUBSCRIPTIONS)].fill(NO_RESETS),
    );
  });

  test('监听抛错不影响写的结果：调用方拿到成功、文件已换、别的订阅方照常收到，错误记进日志', async () => {
    const { file, ctx, state, errors } = await setup();
    await state.register(PLUGIN, [count]);
    ctx.state.watch(count, () => {
      throw new Error('监听写错了');
    });
    const untouched = vi.fn<() => void>();
    ctx.state.watch(count, untouched);
    const peer = peerOf(state);
    const subscriber = await peer.watch(PLUGIN, 'count');

    const outcome = await outcomeOf(
      peer.call('update', { plugin: PLUGIN, name: 'count', value: 5, expectedRevision: 0 }),
    );

    expect(outcome).toEqual({ revision: 1 });
    expect(await readCountFile(file)).toEqual({ version: 1, revision: 1, value: 5 });
    expect(untouched).toHaveBeenCalledTimes(1);
    expect(subscriber.events).toEqual([{ value: 5, revision: 1 }]);
    expect(errors).toEqual([expect.stringContaining(`${PLUGIN}/count`)]);
    expect(errors[0]).toContain('监听写错了');
  });

  test('update 的值不合这个插件的声明：INVALID_INPUT，不落盘', async () => {
    const { file, state } = await setup();
    await state.register(PLUGIN, [count]);
    const peer = peerOf(state);
    const outcome = await outcomeOf(
      peer.call('update', { plugin: PLUGIN, name: 'count', value: 'bad', expectedRevision: 0 }),
    );
    expect(outcome).toMatchObject({ code: 'INVALID_INPUT' });
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('changes：开场是整份，之后每次被改推一份新的整份；撤销时 reset', async () => {
    const { state } = await setup();
    const unregister = await state.register(PLUGIN, [count]);
    const peer = peerOf(state);
    const watch = await peer.watch(PLUGIN, 'count');
    expect(watch.opening).toEqual({ value: 0, revision: 0 });
    const ref = { plugin: PLUGIN, name: 'count' };
    await peer.call('update', { ...ref, value: 1, expectedRevision: 0 });
    await peer.call('update', { ...ref, value: 1, expectedRevision: 1 });
    // 值没变、revision 变了也算一次
    expect(watch.events).toEqual([
      { value: 1, revision: 1 },
      { value: 1, revision: 2 },
    ]);
    await unregister();
    expect(watch.resets).toBe(1);
  });
});

test('一个插件的状态目录在哪由状态服务说；不是插件 id 就拒（需求 0244）', async () => {
  const { home, state } = await setup();
  expect(state.filesOf('openatelier.demo-service')).toEqual([
    join(home, 'state/openatelier.demo-service'),
  ]);
  expect(() => state.filesOf('../config')).toThrow('不是插件 id');
});
