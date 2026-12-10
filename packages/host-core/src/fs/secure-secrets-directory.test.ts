import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { secureSecretsDirectory } from './secure-secrets-directory.ts';

const PERMISSION_BITS = 0o777;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function newRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-secrets-'));
  roots.push(root);
  return root;
}

test('没有密钥目录就建一个只有自己能进的', async () => {
  const directory = join(await newRoot(), 'secrets');
  const warnings: string[] = [];
  await secureSecretsDirectory(directory, (message) => warnings.push(message));
  expect((await stat(directory)).mode & PERMISSION_BITS).toBe(0o700);
  expect(warnings).toEqual([]);
});

test('已有的目录收回 700；别人能读的密钥文件提醒，不替它改', async () => {
  const directory = join(await newRoot(), 'secrets');
  await mkdir(directory, { mode: 0o755 });
  await chmod(directory, 0o755);
  await writeFile(join(directory, 'model-providers.json'), '{}', { mode: 0o644 });
  await chmod(join(directory, 'model-providers.json'), 0o644);
  await writeFile(join(directory, 'private.json'), '{}', { mode: 0o600 });
  const warnings: string[] = [];
  await secureSecretsDirectory(directory, (message) => warnings.push(message));
  expect((await stat(directory)).mode & PERMISSION_BITS).toBe(0o700);
  expect(warnings).toEqual([
    '密钥文件 model-providers.json 的权限是 644，别人也能读写；建议改成 600',
  ]);
  expect((await stat(join(directory, 'model-providers.json'))).mode & PERMISSION_BITS).toBe(0o644);
});

test('数据目录都不在时照实报错，不替用户建出来', async () => {
  const directory = join(await newRoot(), 'missing-home', 'secrets');
  await expect(secureSecretsDirectory(directory, () => undefined)).rejects.toThrow('ENOENT');
});
