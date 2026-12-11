import { randomUUID } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { format } from 'node:util';
import { RemoteError, secretRefSchema } from '@openatelier/protocol';
import type { SecretsApi } from '@openatelier/sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { applyDiskEffects } from '../plugins/store/disk-effects.ts';
import { PluginStore } from '../plugins/store/plugin-store.ts';
import { SECRET_FILE_FORMAT, SecretStore } from './secret-store.ts';

const PERMISSION_BITS = 0o777;
const KEEPER = 'alice.keeper';
const OTHER = 'bob.other';

/** 这次调用失败时抛的东西；成功了回 `undefined`。 */
function errorOf(pending: Promise<unknown>): Promise<unknown> {
  return pending.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
}

/** 这次调用以 RemoteError 失败时的错误码；成功了或者抛的不是 RemoteError 回 `undefined`。 */
async function codeOf(pending: Promise<unknown>): Promise<string | undefined> {
  const error = await errorOf(pending);
  return error instanceof RemoteError ? error.code : undefined;
}

/** 插件是 JS：类型挡不住它传进来什么。方法写法的参数是双向兼容的，所以 SecretsApi 能直接当它用。 */
interface UntypedSecrets {
  put(...args: readonly unknown[]): Promise<unknown>;
  resolve(...args: readonly unknown[]): Promise<unknown>;
  delete(...args: readonly unknown[]): Promise<unknown>;
}

function untyped(secrets: SecretsApi): UntypedSecrets {
  return secrets;
}

describe('密钥保管（需求 0248）', () => {
  let root: string;
  let home: string;
  let warnings: string[];
  let store: SecretStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), '密钥 保管-'));
    home = join(root, '数据 目录');
    await mkdir(home);
    warnings = [];
    store = new SecretStore({
      home,
      logger: {
        warn: (pattern: string, ...args: unknown[]) => warnings.push(format(pattern, ...args)),
      },
    });
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function fileOf(id: string): string {
    return join(home, 'secrets', 'plugins', `${id}.json`);
  }

  test('存、换回、列、删：引用是 secret:<插件 id>/<名字>，列出来的不带明文、按名字排（A1、A2）', async () => {
    const secrets = store.apiFor(KEEPER);
    const ref = await secrets.put('zeta', 'z-明文');
    expect(ref).toBe('secret:alice.keeper/zeta');
    await secrets.put('alpha', 'a-明文');
    expect(await secrets.resolve(ref)).toBe('z-明文');
    const listed = await secrets.list();
    expect(listed.map((listing) => listing.name)).toEqual(['alpha', 'zeta']);
    expect(listed[1]).toEqual({ name: 'zeta', ref, updatedAt: expect.any(String) });
    expect(Number.isNaN(Date.parse(listed[1]?.updatedAt ?? ''))).toBe(false);
    expect(JSON.stringify(listed)).not.toContain('明文');
    await secrets.delete('zeta');
    await secrets.delete('zeta');
    expect(await codeOf(secrets.resolve(ref))).toBe('NOT_FOUND');
    expect((await secrets.list()).map((listing) => listing.name)).toEqual(['alpha']);
  });

  test('覆盖：同一个名字再存，换回来的是新的', async () => {
    const secrets = store.apiFor(KEEPER);
    const ref = await secrets.put('token', '旧的');
    expect(await secrets.put('token', '新的')).toBe(ref);
    expect(await secrets.resolve(ref)).toBe('新的');
    expect(await secrets.list()).toHaveLength(1);
  });

  test('文件 600、secrets/ 和 secrets/plugins/ 目录 700，没先 start 也按 700 建；按 0238 的格式存；不留临时文件（A1）', async () => {
    await store.apiFor(KEEPER).put('token', '明文');
    expect((await stat(fileOf(KEEPER))).mode & PERMISSION_BITS).toBe(0o600);
    expect((await stat(join(home, 'secrets'))).mode & PERMISSION_BITS).toBe(0o700);
    expect((await stat(join(home, 'secrets', 'plugins'))).mode & PERMISSION_BITS).toBe(0o700);
    expect(JSON.parse(await readFile(fileOf(KEEPER), 'utf8'))).toEqual({
      format: SECRET_FILE_FORMAT,
      secrets: { token: { value: '明文', updatedAt: expect.any(String) } },
    });
    expect(await readdir(join(home, 'secrets', 'plugins'))).toEqual([`${KEEPER}.json`]);
  });

  test('start：secrets/、secrets/plugins/ 收回 700，插件的密钥文件收回 600；写到一半留下的临时文件删掉；数据目录不在就照实报错、不替它建（A1）', async () => {
    const pluginsDirectory = join(home, 'secrets', 'plugins');
    await mkdir(pluginsDirectory, { recursive: true, mode: 0o755 });
    await chmod(join(home, 'secrets'), 0o755);
    await chmod(pluginsDirectory, 0o755);
    await writeFile(fileOf(KEEPER), '{}', { mode: 0o644 });
    await chmod(fileOf(KEEPER), 0o644);
    const leftover = `${fileOf(KEEPER)}.${randomUUID()}.tmp`;
    await writeFile(leftover, '{"明文":1}', { mode: 0o600 });
    await store.start();
    expect((await stat(join(home, 'secrets'))).mode & PERMISSION_BITS).toBe(0o700);
    expect((await stat(pluginsDirectory)).mode & PERMISSION_BITS).toBe(0o700);
    expect((await stat(fileOf(KEEPER))).mode & PERMISSION_BITS).toBe(0o600);
    expect(await readdir(pluginsDirectory)).toEqual([`${KEEPER}.json`]);
    const missing = new SecretStore({
      home: join(root, '不在的'),
      logger: { warn: () => undefined },
    });
    await expect(missing.start()).rejects.toThrow('ENOENT');
  });

  test('别的插件的引用：回 PERMISSION_DENIED，不去读那个文件；只列自己的（A2）', async () => {
    const ref = await store.apiFor(KEEPER).put('token', '明文');
    const other = store.apiFor(OTHER);
    expect(await codeOf(other.resolve(ref))).toBe('PERMISSION_DENIED');
    const refusal = String(await errorOf(other.resolve(ref)));
    expect(refusal).toContain('不是你存的');
    expect(refusal).not.toContain('明文');
    expect(await other.list()).toEqual([]);
    await chmod(fileOf(KEEPER), 0o000);
    expect(await codeOf(other.resolve(ref))).toBe('PERMISSION_DENIED');
    await chmod(fileOf(KEEPER), 0o600);
  });

  test('入参不合规回 INVALID_INPUT；合规但没有回 NOT_FOUND；constructor 这类名字也只是没有（A2）', async () => {
    const secrets = store.apiFor(KEEPER);
    expect(await codeOf(secrets.put('Upper', 'x'))).toBe('INVALID_INPUT');
    expect(await codeOf(secrets.put('a/b', 'x'))).toBe('INVALID_INPUT');
    expect(await codeOf(untyped(secrets).put('token', 1))).toBe('INVALID_INPUT');
    expect(await codeOf(untyped(secrets).put(undefined, 'x'))).toBe('INVALID_INPUT');
    expect(await codeOf(secrets.delete('../x'))).toBe('INVALID_INPUT');
    expect(await codeOf(untyped(secrets).resolve('alice.keeper/token'))).toBe('INVALID_INPUT');
    expect(await codeOf(untyped(secrets).resolve('secret:alice.keeper/a/b'))).toBe('INVALID_INPUT');
    expect(await codeOf(untyped(secrets).resolve(42))).toBe('INVALID_INPUT');
    const misuse = String(await errorOf(untyped(secrets).put('明文 sk-1', 'token')));
    expect(misuse).not.toContain('sk-1');
    expect(String(await errorOf(untyped(secrets).resolve('sk-1')))).not.toContain('sk-1');
    const missing = secrets.resolve(secretRefSchema.parse('secret:alice.keeper/sk-1'));
    expect(String(await errorOf(missing))).not.toContain('sk-1');
    expect(await codeOf(secrets.resolve(secretRefSchema.parse('secret:alice.keeper/token')))).toBe(
      'NOT_FOUND',
    );
    await secrets.put('other', 'x');
    expect(
      await codeOf(secrets.resolve(secretRefSchema.parse('secret:alice.keeper/constructor'))),
    ).toBe('NOT_FOUND');
    expect(await codeOf(untyped(secrets).resolve('secret:alice.keeper/__proto__'))).toBe(
      'INVALID_INPUT',
    );
  });

  test('同一个插件同时存几个：一个也不丢', async () => {
    const secrets = store.apiFor(KEEPER);
    const names = Array.from({ length: 20 }, (_, index) => `key-${String(index).padStart(2, '0')}`);
    await Promise.all(names.map((name) => secrets.put(name, name)));
    expect((await secrets.list()).map((listing) => listing.name)).toEqual(names);
    const again = store.apiFor(KEEPER);
    await Promise.all([again.put('later', 'x'), secrets.delete('key-00')]);
    expect((await again.list()).map((listing) => listing.name)).toContain('later');
  });

  test.each([
    ['不是 JSON', '{坏的'],
    ['格式号不对', JSON.stringify({ format: 2, secrets: {} })],
    ['字段不对', JSON.stringify({ format: SECRET_FILE_FORMAT, secrets: { token: { value: 1 } } })],
  ])('读不出（%s）：当没有、记警告；下次存整份盖掉，不留底', async (_case, content) => {
    await mkdir(join(home, 'secrets', 'plugins'), { recursive: true });
    await writeFile(fileOf(KEEPER), content, { mode: 0o600 });
    const secrets = store.apiFor(KEEPER);
    expect(await secrets.list()).toEqual([]);
    expect(await codeOf(secrets.resolve(secretRefSchema.parse('secret:alice.keeper/token')))).toBe(
      'NOT_FOUND',
    );
    await secrets.delete('token');
    expect(await readFile(fileOf(KEEPER), 'utf8')).toBe(content);
    expect(warnings[0]).toBe(`插件 ${KEEPER} 的密钥文件读不出，当它没有密钥；下次存的时候整份盖掉`);
    const ref = await secrets.put('token', '新的');
    expect(await secrets.resolve(ref)).toBe('新的');
    expect(await readdir(join(home, 'secrets', 'plugins'))).toEqual([`${KEEPER}.json`]);
  });

  test('读盘本身出错（文件位置是个目录）：原样抛，不盖掉', async () => {
    await mkdir(fileOf(KEEPER), { recursive: true });
    const secrets = store.apiFor(KEEPER);
    await expect(secrets.put('token', 'x')).rejects.toThrow('EISDIR');
    await expect(secrets.list()).rejects.toThrow('EISDIR');
    expect((await stat(fileOf(KEEPER))).isDirectory()).toBe(true);
  });

  test('trash-secrets 时密钥文件进废纸篓，别的插件的不动；trash-data（只管配置和状态）不动它（A6，需求 0254 出入第 4 条）', async () => {
    const trashBin = join(root, '废纸篓');
    await mkdir(trashBin);
    const plugins = new PluginStore({
      home,
      moveToTrash: (path) => rename(path, join(trashBin, `${randomUUID()}-${basename(path)}`)),
      logger: { warn: () => undefined },
    });
    const locators = { data: [], secrets: (id: string) => store.filesOf(id) };
    await store.apiFor(KEEPER).put('token', '甲的');
    const otherRef = await store.apiFor(OTHER).put('token', '别人的');
    await applyDiskEffects(
      plugins,
      [
        { type: 'stop', id: KEEPER },
        { type: 'trash-data', id: KEEPER },
      ],
      locators,
    );
    expect(await store.apiFor(KEEPER).list()).toHaveLength(1);
    await applyDiskEffects(plugins, [{ type: 'trash-secrets', id: KEEPER }], locators);
    expect(await store.apiFor(KEEPER).list()).toEqual([]);
    expect(await store.apiFor(OTHER).resolve(otherRef)).toBe('别人的');
    const trashed = await readdir(trashBin);
    expect(trashed.map((name) => name.slice(name.indexOf('-', 36) + 1))).toEqual([
      `${KEEPER}.json`,
    ]);
  });

  test('filesOf 报这个插件的密钥文件（不管在不在），连同写到一半留下的临时文件；别的插件的不报；不是插件 id 的拿不到 api、问不了位置（A6）', async () => {
    expect(store.filesOf(KEEPER)).toEqual([fileOf(KEEPER)]);
    await store.apiFor(OTHER).put('token', '别人的');
    const leftover = `${fileOf(KEEPER)}.${randomUUID()}.tmp`;
    await writeFile(leftover, '{"明文":1}', { mode: 0o600 });
    await writeFile(`${fileOf(OTHER)}.${randomUUID()}.tmp`, '{}', { mode: 0o600 });
    expect(store.filesOf(KEEPER)).toEqual([fileOf(KEEPER), leftover]);
    expect(store.filesOf(OTHER)).toHaveLength(2);
    expect(() => store.filesOf('../secrets')).toThrow('不是插件 id');
    expect(() => store.apiFor('../secrets')).toThrow('不是插件 id');
  });
});
