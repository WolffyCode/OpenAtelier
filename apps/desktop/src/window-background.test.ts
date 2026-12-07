import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createWindowBackgroundStore } from './window-background.ts';

const FILE_NAME = 'window-background.json';
const DARK_CHROME = '#21252b';
const LIGHT_CHROME = '#f6f8fa';
const directories: string[] = [];

async function freshDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'openatelier-window-background-'));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('窗口底色的记录（需求 0103）', () => {
  test('第一次打开没有记录；记下以后重开读得到', async () => {
    const directory = await freshDirectory();
    const store = createWindowBackgroundStore(directory);
    expect(store.read()).toBeUndefined();
    await store.remember(LIGHT_CHROME);
    expect(store.read()).toBe(LIGHT_CHROME);
    expect(createWindowBackgroundStore(directory).read()).toBe(LIGHT_CHROME);
  });

  test('数据目录还没建：记的时候建出来', async () => {
    const directory = join(await freshDirectory(), 'desktop');
    await createWindowBackgroundStore(directory).remember(DARK_CHROME);
    expect(createWindowBackgroundStore(directory).read()).toBe(DARK_CHROME);
  });

  test('跟上次一样就不写', async () => {
    const directory = await freshDirectory();
    const store = createWindowBackgroundStore(directory);
    await store.remember(DARK_CHROME);
    const file = join(directory, FILE_NAME);
    await writeFile(file, JSON.stringify({ color: LIGHT_CHROME }));
    const before = await stat(file);
    await store.remember(DARK_CHROME);
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ color: LIGHT_CHROME });
  });

  test.each([['不是 JSON'], ['{}'], ['{"color":"red"}'], ['{"color":"#fff"}'], ['null']])(
    '记录坏了（%s）：当没有',
    async (text) => {
      const directory = await freshDirectory();
      await writeFile(join(directory, FILE_NAME), text);
      expect(createWindowBackgroundStore(directory).read()).toBeUndefined();
    },
  );
});
