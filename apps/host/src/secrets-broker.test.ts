// 密钥保管经服务中介交结果（需求 0255 A12，设计验收 28 的〔服务〕那半，K14 挪过来的）：甲、乙两个个人插件夹具现打成包放进插件仓，
// 起真实的 host 进程，从协议调它们的服务。甲存的密钥回引用、自己换得回明文；乙拿甲的引用去换，回「不是你存的」，不漏明文。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { secretRefSchema, z } from '@openatelier/sdk';
import { PLUGIN_SOURCES } from '@openatelier/testkit/node';
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';
import {
  packPlugin,
  scratchPluginHome,
  startPluginStoreHost,
} from './testing/plugin-store-hosts.ts';
import { activatePlugins, call, callOk, openClient } from './testing/protocol-session.ts';

// 两个包都要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 180_000;
const VERSION = '0.1.0-beta';
const KEEPER_ID = 'tester.secret-keeper';
const THIEF_ID = 'tester.secret-thief';
const VAULT = `${KEEPER_ID}/vault`;
const THIEF = `${THIEF_ID}/thief`;
const SECRET = '甲的口令 x+1';

let directory: string;
let keeperPackage: string;
let thiefPackage: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'oa-secrets-packages-'));
  // 个人插件夹具不签名，跟本地导入的一样
  keeperPackage = await packPlugin(join(directory, 'keeper'), {
    source: PLUGIN_SOURCES.secretKeeper,
    version: VERSION,
    isSigned: false,
  });
  thiefPackage = await packPlugin(join(directory, 'thief'), {
    source: PLUGIN_SOURCES.secretThief,
    version: VERSION,
    isSigned: false,
  });
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

test(
  '甲存乙偷经服务中介：甲的 store 回引用、reveal 换回明文；乙拿这个引用 steal 回 PERMISSION_DENIED，不带明文',
  async () => {
    const { home } = await scratchPluginHome();
    await placePluginPackage(home, keeperPackage, { origin: 'local' });
    await placePluginPackage(home, thiefPackage, { origin: 'local' });
    const host = await startPluginStoreHost(home);
    const { client } = await openClient(host);
    onTestFinished(() => client.close());
    // 个人插件注册了不跑：像页面触发那样请 host 把两个的后台部分带起来
    await activatePlugins(client, [KEEPER_ID, THIEF_ID]);

    const stored = await callOk(client, `${VAULT}.store`, { name: 'token', value: SECRET });
    const { ref } = z.object({ ref: secretRefSchema }).parse(stored);
    expect(await callOk(client, `${VAULT}.reveal`, { ref })).toEqual({ value: SECRET });

    const stolen = await call(client, `${THIEF}.steal`, { ref });
    expect(stolen.result).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(JSON.stringify(stolen)).not.toContain(SECRET);
  },
  TEST_TIMEOUT_MS,
);
