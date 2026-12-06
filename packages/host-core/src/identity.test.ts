import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { issueWindowCredential, loadHostId, MIN_WINDOW_CREDENTIAL_LENGTH } from './identity.ts';

const directories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'openatelier-identity-'));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('窗口凭据', () => {
  test('签一份写进给的文件，权限 0600（文件原来就有也改成 0600）；只认这一份', async () => {
    const directory = await temporaryDirectory();
    const file = join(directory, 'credential');
    await writeFile(file, 'old', { mode: 0o644 });
    const credentials = await issueWindowCredential(file);
    const issued = await readFile(file, 'utf8');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(issued).not.toBe('old');
    expect(credentials.verify(issued)).toBe(true);
    expect(credentials.verify(`${issued}x`)).toBe(false);
    expect(credentials.verify('')).toBe(false);
  });

  test('没给文件时不签，谁都连不上', async () => {
    const credentials = await issueWindowCredential(undefined);
    expect(credentials.verify('anything')).toBe(false);
  });

  test('再认的凭据跟文件里的一样都能连；太短的不认', async () => {
    const directory = await temporaryDirectory();
    const file = join(directory, 'credential');
    const credentials = await issueWindowCredential(file);
    const fromLauncher = 'l'.repeat(MIN_WINDOW_CREDENTIAL_LENGTH);
    credentials.allow(fromLauncher);
    expect(credentials.verify(fromLauncher)).toBe(true);
    expect(credentials.verify(await readFile(file, 'utf8'))).toBe(true);
    expect(() => credentials.allow('short')).toThrow('至少');
    expect(credentials.verify('short')).toBe(false);
  });
});

describe('hostId', () => {
  test('第一次生成 host_ 开头的 id 存进数据目录，以后读出来的一样', async () => {
    const home = await temporaryDirectory();
    const first = await loadHostId(home);
    expect(first).toMatch(/^host_[0-9A-Z]{26}$/);
    expect(await loadHostId(home)).toBe(first);
    expect((await readFile(join(home, 'host-id'), 'utf8')).trim()).toBe(first);
  });

  test('文件坏了就报错，不悄悄换一个新的', async () => {
    const home = await temporaryDirectory();
    await writeFile(join(home, 'host-id'), 'not-a-host-id');
    await expect(loadHostId(home)).rejects.toThrow(/hostId/);
  });
});
