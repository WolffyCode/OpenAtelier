import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { engineConfigPathOf, prepareEngineHome } from './engine-home.ts';

const PERMISSION_BITS = 0o777;
let openatelierHome = '';

afterEach(async () => {
  await rm(openatelierHome, { recursive: true, force: true });
});

test('引擎目录 0700，config.json 和 secret.json 都是 0600；配置里只有密码的 bcrypt 哈希，明文只在 secret.json', async () => {
  openatelierHome = await mkdtemp(join(tmpdir(), 'oa-engine-home-'));
  const engineHome = join(openatelierHome, 'engine');
  const prepared = await prepareEngineHome(engineHome);
  const configText = await readFile(engineConfigPathOf(prepared.engineHome), 'utf8');
  const secret: unknown = JSON.parse(
    await readFile(join(prepared.engineHome, 'secret.json'), 'utf8'),
  );

  expect(prepared.engineHome).toBe(engineHome);
  expect((await stat(prepared.engineHome)).mode & PERMISSION_BITS).toBe(0o700);
  expect((await stat(engineConfigPathOf(prepared.engineHome))).mode & PERMISSION_BITS).toBe(0o600);
  expect((await stat(join(prepared.engineHome, 'secret.json'))).mode & PERMISSION_BITS).toBe(0o600);
  expect(secret).toEqual({ password: prepared.password });
  expect(configText).not.toContain(prepared.password);
  expect(JSON.parse(configText).daemon.auth.password).toMatch(/^\$2[aby]\$12\$/);
  expect(prepared.outputLogPath).toBe(join(prepared.engineHome, 'engine-output.log'));
});

test('每次启动换一个密码，重写配置', async () => {
  openatelierHome = await mkdtemp(join(tmpdir(), 'oa-engine-home-'));
  const first = await prepareEngineHome(join(openatelierHome, 'engine'));
  const second = await prepareEngineHome(join(openatelierHome, 'engine'));

  expect(second.password).not.toBe(first.password);
  const secret: unknown = JSON.parse(
    await readFile(join(second.engineHome, 'secret.json'), 'utf8'),
  );
  expect(secret).toEqual({ password: second.password });
});
