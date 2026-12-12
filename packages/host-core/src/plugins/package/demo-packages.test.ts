import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRASH_ON_IMPORT, PLUGIN_SOURCES, TEST_SIGNING_KEY_PEM } from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PACKING_TIMEOUT_MS, packAndVerify } from './package-testing.ts';

describe('demo 和个人插件夹具现打成包（需求 0243）', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), '插件 夹具 包-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test(
    '两个 demo 用测试钥匙签得上、过五关；种类按签名算；同一份源码按别的版本号重打，指纹不变（A3、A4）',
    async () => {
      const service = await packAndVerify(root, {
        source: PLUGIN_SOURCES.demoService,
        version: '0.1.0-beta',
        signingKeyPem: TEST_SIGNING_KEY_PEM,
      });
      expect(service.packed.isSigned).toBe(true);
      expect(service.verified).toMatchObject({ ok: true, kind: 'system' });
      const card = await packAndVerify(root, {
        source: PLUGIN_SOURCES.demoCard,
        version: '0.1.0-beta',
        signingKeyPem: TEST_SIGNING_KEY_PEM,
      });
      expect(card.verified).toMatchObject({ ok: true, kind: 'official' });
      const repacked = await packAndVerify(root, {
        source: PLUGIN_SOURCES.demoService,
        version: '0.2.0-beta',
        signingKeyPem: TEST_SIGNING_KEY_PEM,
      });
      if (!service.verified.ok || !repacked.verified.ok) {
        throw new Error('核不过');
      }
      expect(repacked.verified.manifest.version).toBe('0.2.0-beta');
      expect(repacked.verified.manifest.fingerprint).toBe(service.verified.manifest.fingerprint);
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '「import 时就让 host 退出」那一版打得出、签得上，后台入口顶上就是退出（A5）',
    async () => {
      const crash = await packAndVerify(root, {
        source: PLUGIN_SOURCES.demoService,
        version: '0.3.0-beta',
        overlay: CRASH_ON_IMPORT,
        signingKeyPem: TEST_SIGNING_KEY_PEM,
      });
      expect(crash.verified).toMatchObject({ ok: true, kind: 'system' });
      const hostCode = await readFile(join(crash.unpacked.directory, 'host.js'), 'utf8');
      expect(hostCode).toContain('OPENATELIER_HOME');
      expect(hostCode).toContain('process.exit(1)');
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '六个个人插件夹具不签名打得出，按签名算是个人插件（0243 A6；两个密钥夹具是 0248 A7）',
    async () => {
      for (const source of [
        PLUGIN_SOURCES.greeterNew,
        PLUGIN_SOURCES.greeterPlain,
        PLUGIN_SOURCES.greeterTakes,
        PLUGIN_SOURCES.badge,
        PLUGIN_SOURCES.secretKeeper,
        PLUGIN_SOURCES.secretThief,
      ]) {
        const { packed, verified } = await packAndVerify(root, { source, version: '0.1.0-beta' });
        expect(packed.isSigned).toBe(false);
        expect(verified).toMatchObject({ ok: true, kind: 'personal' });
      }
    },
    PACKING_TIMEOUT_MS,
  );
});
