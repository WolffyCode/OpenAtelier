// 设计验收 28 的单测层（需求 0248 A7）：两个密钥夹具（甲存、乙偷）的后台部分直接跑在 SecretStore.apiFor 拼的 ctx 上，
// 服务只记下实现、直接调。经服务中介交结果的〔服务〕那半在 K7：同一对夹具打成包、经 host 跑。
// 夹具是插件、不是 host-core 的依赖，所以按仓库里的路径现 import 它的源码
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_SOURCES } from '@openatelier/testkit/node';
import type { SecretsApi } from '@openatelier/sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SecretStore } from './secret-store.ts';

const PERMISSION_BITS = 0o777;
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const KEEPER = 'tester.secret-keeper';
const THIEF = 'tester.secret-thief';

type Method = (
  input: Readonly<Record<string, string>>,
) => Promise<Readonly<Record<string, unknown>>>;

/** 夹具后台部分用到的那几样 ctx：密钥是真的，服务只记下实现。 */
interface FixtureContext {
  readonly secrets: SecretsApi;
  readonly services: {
    provide(contract: unknown, implementation: { readonly methods: Record<string, Method> }): void;
  };
}

interface FixtureModule {
  readonly apply: (ctx: FixtureContext) => void;
}

/** 跑一个夹具的 apply，回它提供的服务的方法。 */
async function startFixture(source: string, secrets: SecretsApi): Promise<Record<string, Method>> {
  const entry = new URL(`${source}/src/host/index.ts`, REPOSITORY_ROOT);
  const fixture: FixtureModule = await import(entry.href);
  let provided: Record<string, Method> | undefined;
  fixture.apply({
    secrets,
    services: {
      provide: (_contract, implementation) => {
        provided = implementation.methods;
      },
    },
  });
  if (provided === undefined) {
    throw new Error(`${source} 没提供服务`);
  }
  return provided;
}

/** 调夹具服务的一个方法。 */
function call(
  methods: Record<string, Method>,
  name: string,
  input: Readonly<Record<string, string>> = {},
): Promise<Readonly<Record<string, unknown>>> {
  const method = methods[name];
  if (method === undefined) {
    throw new Error(`没有方法 ${name}`);
  }
  return method(input);
}

describe('甲存乙偷（设计验收 28 单测层，需求 0248 A7）', () => {
  let root: string;
  let home: string;
  let store: SecretStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), '甲存 乙偷-'));
    home = join(root, '数据 目录');
    await mkdir(home);
    store = new SecretStore({ home, logger: { warn: () => undefined } });
    await store.start();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('甲存拿到引用、换回明文；乙拿甲的引用去换，回「不是你存的」；各列各的；文件 600、目录 700', async () => {
    const keeper = await startFixture(PLUGIN_SOURCES.secretKeeper, store.apiFor(KEEPER));
    const thief = await startFixture(PLUGIN_SOURCES.secretThief, store.apiFor(THIEF));
    const { ref } = await call(keeper, 'store', { name: 'token', value: '甲的 明文' });
    expect(ref).toBe(`secret:${KEEPER}/token`);
    expect(await call(keeper, 'reveal', { ref: String(ref) })).toEqual({ value: '甲的 明文' });
    expect(await call(keeper, 'names')).toEqual({ names: ['token'] });
    await expect(call(thief, 'steal', { ref: String(ref) })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: '这个密钥不是你存的',
    });
    expect(await store.apiFor(THIEF).list()).toEqual([]);
    const file = join(home, 'secrets', 'plugins', `${KEEPER}.json`);
    expect((await stat(file)).mode & PERMISSION_BITS).toBe(0o600);
    expect((await stat(join(home, 'secrets'))).mode & PERMISSION_BITS).toBe(0o700);
    expect((await stat(join(home, 'secrets', 'plugins'))).mode & PERMISSION_BITS).toBe(0o700);
  });

  test('乙拿自己 id 下没有的名字、拆不开的引用去换：照实回 NOT_FOUND、INVALID_INPUT', async () => {
    const thief = await startFixture(PLUGIN_SOURCES.secretThief, store.apiFor(THIEF));
    await expect(call(thief, 'steal', { ref: `secret:${THIEF}/token` })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(call(thief, 'steal', { ref: 'token' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });
});
