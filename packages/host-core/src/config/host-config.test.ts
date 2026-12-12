import { EventEmitter } from 'node:events';
import { chmod, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clientIdSchema, configContract, wireName } from '@openatelier/protocol';
import {
  appearanceConfig,
  createCancellation,
  defineConfig,
  generalConfig,
  keybindingsConfig,
  z,
  type PluginCaller,
} from '@openatelier/sdk';
import { Context } from 'cordis';
import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest';
import type { DirectoryWatcher } from '../fs/directory-watches.ts';
import { codeOf, exists } from '../fs/fs-testing.ts';
import { RemoteHub } from '../remote/remote-hub.ts';
import { SYSTEM_TIMERS } from '../timers.ts';
import { provideConfigService } from './config-service.ts';
import { CONFIG_FILES, type ConfigFiles } from './config-files.ts';
import { HostConfigService, type HostConfigOptions } from './host-config.ts';

// 系统的事件什么时候送到由系统定，机器忙时晚得多；等的是状态，给足时间
const SYSTEM_EVENT_WAIT = { timeout: 10_000 };
const LOCKED = 0o000;
const READABLE = 0o600;

let home: string;
const running: HostConfigService[] = [];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'openatelier-config-'));
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((config) => config.close()));
  await rm(home, { recursive: true, force: true });
});

async function startConfig(options: Partial<HostConfigOptions> = {}): Promise<HostConfigService> {
  const config = new HostConfigService(new Context(), {
    home,
    timers: SYSTEM_TIMERS,
    ownerOf: () => undefined,
    ...options,
  });
  running.push(config);
  await config.start();
  return config;
}

/** 从来不报变化的监听：host 还没读到用户刚手改的内容，就是这个样子。 */
function silentWatcher(): DirectoryWatcher {
  return Object.assign(new EventEmitter(), { close: () => undefined });
}

function fileOf(category: string): string {
  return join(home, 'config', `${category}.json`);
}

async function writeByHand(category: string, text: string): Promise<void> {
  await writeFile(fileOf(category), text);
}

/**
 * 像多数编辑器的安全存盘那样手改：先写到旁边的临时文件，再换过去，host 读不到写了一半的。原地改写（`writeByHand`）
 * 先清空再写，机器忙时 host 会在中间读到空文件、当成什么都没写（全部默认值）。
 */
async function replaceByHand(category: string, text: string): Promise<void> {
  const replacement = `${fileOf(category)}.tmp`;
  await writeFile(replacement, text);
  await rename(replacement, fileOf(category));
}

describe('读', () => {
  test('没有文件：全部是默认值，也不去建文件', async () => {
    const config = await startConfig();
    expect(config.get(generalConfig)).toEqual({ startup: 'last-canvas' });
    expect(config.problems(generalConfig)).toEqual([]);
    expect(await exists(fileOf('general'))).toBe(false);
  });

  test('生成给编辑器用的 schema 文件', async () => {
    await startConfig();
    const schema: unknown = JSON.parse(
      await readFile(join(home, 'schemas', 'keybindings.schema.json'), 'utf8'),
    );
    expect(schema).toMatchObject({ properties: { overrides: { type: 'object' } } });
  });

  test('外观也是一类配置：没写是深色、界面 14（需求 0103、0154），有给编辑器用的 schema', async () => {
    const config = await startConfig();
    expect(config.get(appearanceConfig)).toMatchObject({
      theme: 'openatelier.core/dark',
      uiFontSize: 14,
    });
    const schema: unknown = JSON.parse(
      await readFile(join(home, 'schemas', 'appearance.schema.json'), 'utf8'),
    );
    expect(schema).toMatchObject({ properties: { uiFontSize: { type: 'integer' } } });
  });

  test('外观写错的项只这一项用默认，报出是哪一项（需求 0103）', async () => {
    await startConfig();
    await writeByHand('appearance', '{ "theme": "openatelier.core/light", "uiFontSize": 30 }');
    const config = await startConfig();
    expect(config.get(appearanceConfig)).toMatchObject({
      theme: 'openatelier.core/light',
      uiFontSize: 14,
    });
    expect(config.problems(appearanceConfig)).toMatchObject([
      { kind: 'invalid', path: ['uiFontSize'] },
    ]);
  });

  test('启动时就有文件：读出来', async () => {
    await startConfig();
    await writeByHand('general', '{ "language": "en" }');
    const restarted = await startConfig();
    expect(restarted.get(generalConfig)).toEqual({ language: 'en', startup: 'last-canvas' });
  });

  test('手改存盘：直接改写、换成另一个文件、删掉都跟着变，值没变时不通知', async () => {
    const config = await startConfig();
    const listener = vi.fn<() => void>();
    const stop = config.watch(generalConfig, listener);
    await writeByHand('general', '{ "language": "en" }');
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBe('en'),
      SYSTEM_EVENT_WAIT,
    );
    await replaceByHand('general', '{ "language": "zh-CN" }');
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBe('zh-CN'),
      SYSTEM_EVENT_WAIT,
    );
    await rm(fileOf('general'));
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBeUndefined(),
      SYSTEM_EVENT_WAIT,
    );
    const callsSoFar = listener.mock.calls.length;
    stop();
    await writeByHand('general', '{ "language": "en" }');
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBe('en'),
      SYSTEM_EVENT_WAIT,
    );
    expect(listener).toHaveBeenCalledTimes(callsSoFar);
  });

  test('整个配置目录删了：退回默认值；之后还能改，改完继续跟着手改变', async () => {
    const config = await startConfig();
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    await rm(join(home, 'config'), { recursive: true });
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBeUndefined(),
      SYSTEM_EVENT_WAIT,
    );
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(config.get(generalConfig).language).toBe('en');
    await writeByHand('general', '{ "language": "zh-CN" }');
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBe('zh-CN'),
      SYSTEM_EVENT_WAIT,
    );
  });

  test('配置目录刚被删掉就改设置：自己把目录建回来，改的值写进去了', async () => {
    const config = await startConfig();
    await rm(join(home, 'config'), { recursive: true });
    // 不等「目录没了」那一下：监听重建目录之前就改，写的那一步得自己管目录
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(config.get(generalConfig).language).toBe('en');
    expect(await readFile(fileOf('general'), 'utf8')).toContain('"en"');
  });

  test('解析不了：保留上一次的值，说出文件、行、列；改好了问题就没了', async () => {
    const config = await startConfig();
    await replaceByHand('general', '{ "language": "en" }');
    await vi.waitFor(
      () => expect(config.get(generalConfig).language).toBe('en'),
      SYSTEM_EVENT_WAIT,
    );
    await replaceByHand('general', '{\n  "language": \n}');
    await vi.waitFor(
      () =>
        expect(config.problems(generalConfig)).toEqual([
          {
            kind: 'syntax',
            file: fileOf('general'),
            path: [],
            position: { line: 3, column: 1 },
          },
        ]),
      SYSTEM_EVENT_WAIT,
    );
    expect(config.get(generalConfig).language).toBe('en');
    await replaceByHand('general', '{ "language": "zh-CN" }');
    await vi.waitFor(() => expect(config.problems(generalConfig)).toEqual([]), SYSTEM_EVENT_WAIT);
    expect(config.get(generalConfig).language).toBe('zh-CN');
  });

  test('一条快捷键写错：只有这一条当没写', async () => {
    await startConfig();
    await writeByHand(
      'keybindings',
      '{ "overrides": { "mac": { "shell:closeTab": ["Cmd+W"], "shell:newTab": ["Meta+N"] } } }',
    );
    const config = await startConfig();
    expect(config.get(keybindingsConfig).overrides.mac).toEqual({ 'shell:newTab': ['Meta+N'] });
    expect(config.problems(keybindingsConfig)).toMatchObject([
      { kind: 'invalid', path: ['overrides', 'mac', 'shell:closeTab'] },
    ]);
  });

  test('读不了（没权限）：保留上一次的值，标出来', async () => {
    const config = await startConfig();
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    await chmod(fileOf('general'), LOCKED);
    const update = config.update(generalConfig, [{ op: 'remove', path: ['language'] }]);
    expect(await codeOf(update)).toBe('CONFLICT');
    expect(config.problems(generalConfig)).toMatchObject([
      { kind: 'unreadable', file: fileOf('general'), position: null },
    ]);
    expect(config.get(generalConfig).language).toBe('en');
    await chmod(fileOf('general'), READABLE);
  });
});

describe('写', () => {
  test('第一次改才建文件；改完马上读得到，也通知了', async () => {
    const config = await startConfig();
    const listener = vi.fn<() => void>();
    config.watch(generalConfig, listener);
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(config.get(generalConfig)).toEqual({ language: 'en', startup: 'last-canvas' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await readFile(fileOf('general'), 'utf8')).toBe(
      '{\n  "$schema": "../schemas/general.schema.json",\n  "version": 1,\n  "language": "en"\n}\n',
    );
  });

  test('一起发来的几次改动按先后写，谁也不丢', async () => {
    const config = await startConfig();
    const path = ['overrides', 'mac'];
    await Promise.all([
      config.update(keybindingsConfig, [{ op: 'set', path: [...path, 'a:x'], value: ['Meta+1'] }]),
      config.update(keybindingsConfig, [{ op: 'set', path: [...path, 'a:y'], value: ['Meta+2'] }]),
      config.update(keybindingsConfig, [{ op: 'set', path: [...path, 'a:x'], value: [] }]),
    ]);
    expect(config.get(keybindingsConfig).overrides.mac).toEqual({ 'a:x': [], 'a:y': ['Meta+2'] });
  });

  test('用户刚手改、host 还没读到：按最新的内容改，手改的还在', async () => {
    const config = await startConfig({ startWatcher: silentWatcher });
    await writeByHand('general', '{\n  // 我写的\n  "startup": "first-canvas"\n}\n');
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(config.get(generalConfig)).toEqual({ language: 'en', startup: 'first-canvas' });
    expect(await readFile(fileOf('general'), 'utf8')).toContain('// 我写的');
  });

  test('写到一半文件又变了：从头再来；一直在变就回 CONFLICT', async () => {
    let interruptions = 1;
    const files: ConfigFiles = {
      read: (path) => CONFIG_FILES.read(path),
      replace: async (path, change, warn) => {
        if (interruptions > 0) {
          interruptions -= 1;
          await writeByHand('general', `{ "startup": "first-canvas" /* ${interruptions} */ }`);
        }
        return CONFIG_FILES.replace(path, change, warn);
      },
    };
    const config = await startConfig({ files, startWatcher: silentWatcher });
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(config.get(generalConfig)).toEqual({ language: 'en', startup: 'first-canvas' });
    interruptions = 100;
    const update = config.update(generalConfig, [
      { op: 'set', path: ['language'], value: 'zh-CN' },
    ]);
    expect(await codeOf(update)).toBe('CONFLICT');
  });

  test('有一项不合规则、不认识的项：INVALID_INPUT，一项都不写', async () => {
    const config = await startConfig();
    const wrongValue = config.update(generalConfig, [
      { op: 'set', path: ['startup'], value: 'first-canvas' },
      { op: 'set', path: ['language'], value: 'fr' },
    ]);
    expect(await codeOf(wrongValue)).toBe('INVALID_INPUT');
    const unknownItem = config.update(generalConfig, [{ op: 'set', path: ['version'], value: 9 }]);
    expect(await codeOf(unknownItem)).toBe('INVALID_INPUT');
    expect(await exists(fileOf('general'))).toBe(false);
    expect(config.get(generalConfig)).toEqual({ startup: 'last-canvas' });
  });

  test('别处本来就有写错的：不挡着改这一项', async () => {
    await startConfig();
    await writeByHand('general', '{ "startup": "blank" }');
    const config = await startConfig();
    await config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]);
    expect(config.get(generalConfig).language).toBe('en');
    expect(config.problems(generalConfig)).toMatchObject([{ kind: 'invalid', path: ['startup'] }]);
  });

  test.each([
    ['解析不了', '{ "language": '],
    ['来自更新的版本', '{ "version": 2, "language": "en" }'],
  ])('文件%s：CONFLICT，一个字都不动', async (_why, text) => {
    await startConfig();
    await writeByHand('general', text);
    const config = await startConfig();
    const update = config.update(generalConfig, [
      { op: 'set', path: ['language'], value: 'zh-CN' },
    ]);
    expect(await codeOf(update)).toBe('CONFLICT');
    expect(await readFile(fileOf('general'), 'utf8')).toBe(text);
  });
});

const dynamicConfig = defineConfig({
  category: 'alice.dynamic',
  scope: 'device',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});

test('动态分类的文件热加载、按项校验和 schema 沿用核心配置规则', async () => {
  const config = await startConfig();
  const unregister = await config.register(dynamicConfig);
  const file = join(home, 'config', 'plugins', 'alice.dynamic.json');
  await writeFile(file, '{ "isOn": true }');
  await vi.waitFor(
    () => expect(config.get(dynamicConfig)).toEqual({ isOn: true }),
    SYSTEM_EVENT_WAIT,
  );
  await writeFile(file, '{ "isOn": "错误" }');
  await vi.waitFor(
    () =>
      expect(config.problems(dynamicConfig)).toMatchObject([{ kind: 'invalid', path: ['isOn'] }]),
    SYSTEM_EVENT_WAIT,
  );
  expect(config.get(dynamicConfig)).toEqual({ isOn: false });
  const schema = JSON.parse(
    await readFile(join(home, 'schemas', 'alice.dynamic.schema.json'), 'utf8'),
  );
  expect(schema).toMatchObject({ properties: { isOn: { type: 'boolean' } } });
  await expect(config.register(dynamicConfig)).rejects.toThrow('已登记');
  await unregister();
  expect(() => config.get(dynamicConfig)).toThrow('没有');
});

test.each(['撤销分类', '关闭服务'])(
  '%s 等动态分类已经受理的写落盘，拒绝撤销后的写',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const config = await startConfig({
      startWatcher: silentWatcher,
      files: {
        ...CONFIG_FILES,
        replace: async (file, change, warn) => {
          entered.resolve();
          await release.promise;
          return CONFIG_FILES.replace(file, change, warn);
        },
      },
    });
    const unregister = await config.register(dynamicConfig);
    const category = config.category(dynamicConfig.category);
    const writing = config.update(dynamicConfig, [{ op: 'set', path: ['isOn'], value: true }]);
    await entered.promise;
    let isClosed = false;
    const closing = (action === '撤销分类' ? unregister() : config.close()).then(() => {
      isClosed = true;
    });
    await Promise.resolve();
    expect(isClosed).toBe(false);
    await expect(category.update([])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    release.resolve();
    await Promise.all([writing, closing]);
    expect(
      JSON.parse(await readFile(join(home, 'config', 'plugins', 'alice.dynamic.json'), 'utf8')),
    ).toMatchObject({ isOn: true });
  },
);

test('host 配置必须显式提供调用方识别入口', () => {
  expectTypeOf<Pick<HostConfigOptions, 'ownerOf'>>().toEqualTypeOf<
    Required<Pick<HostConfigOptions, 'ownerOf'>>
  >();
});

test('一个插件的配置文件和 schema 在哪由配置服务说；不是插件 id 就拒（需求 0244）', async () => {
  const config = await startConfig();
  expect(config.filesOf('openatelier.demo-service')).toEqual([
    join(home, 'config/plugins/openatelier.demo-service.json'),
    join(home, 'schemas/openatelier.demo-service.schema.json'),
  ]);
  expect(() => config.filesOf('../appearance')).toThrow('不是插件 id');
});

// 不走帧，直接调 hub 上登记的实现；给了 caller 就像后台插件经 ctx.services.use 在进程内调
async function configPeer(caller: PluginCaller) {
  const hub = new RemoteHub();
  provideConfigService(hub, await startConfig());
  const call = {
    clientId: clientIdSchema.parse('client-1'),
    signal: createCancellation().signal,
    caller,
  };
  const update = hub.findMethod(wireName(configContract, 'update'));
  const values = hub.findTopic(wireName(configContract, 'values'));
  if (update === undefined || values === undefined) {
    throw new Error('没有配置服务');
  }
  const sink = { push: () => undefined, refresh: () => undefined, reset: () => undefined };
  return {
    update: (category: string) =>
      update.implementation(
        { category, changes: [{ op: 'set', path: ['language'], value: 'en' }] },
        call,
      ),
    read: (category: string) =>
      values.implementation({ category }, { cursor: undefined, caller }, sink),
  };
}

describe('配置服务按进程内的调用方核（需求 0252 一审 M4）', () => {
  test('个人插件写核心分类、读别的插件的分类：PERMISSION_DENIED；系统插件写核心分类照常', async () => {
    const personal = await configPeer({ id: 'alice.thing', kind: 'personal' });
    await expect(personal.update(generalConfig.category)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(personal.read('bob.other')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const system = await configPeer({ id: 'openatelier.system-thing', kind: 'system' });
    await expect(system.update(generalConfig.category)).resolves.toEqual({});
  });
});
