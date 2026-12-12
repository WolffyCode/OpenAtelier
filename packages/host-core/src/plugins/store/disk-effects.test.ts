import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { RemoteError } from '@openatelier/protocol';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { applyDiskEffects } from './disk-effects.ts';
import { PluginStore } from './plugin-store.ts';

const ID = 'openatelier.demo-service';

async function refuseTrash(): Promise<void> {
  throw new RemoteError({ code: 'UNAVAILABLE', message: '这台电脑暂时不能移到废纸篓' });
}

describe('盘上副作用的执行（需求 0244）', () => {
  let root: string;
  let home: string;
  let trashBin: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), '副作用 执行-'));
    home = join(root, '数据 目录');
    trashBin = join(root, '废纸篓');
    await mkdir(home);
    await mkdir(trashBin);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function storeWithVersions(
    moveToTrash: (path: string) => Promise<void>,
    ...versions: string[]
  ): Promise<PluginStore> {
    const store = new PluginStore({ home, moveToTrash, logger: { warn: () => undefined } });
    await store.ensureStaging();
    for (const version of versions) {
      const unpacked = join(store.paths.staging, `unpack-${version}`);
      await mkdir(unpacked);
      await writeFile(join(unpacked, 'plugin.json'), '{}');
      await store.place(ID, version, unpacked);
    }
    return store;
  }

  async function intoTrashBin(path: string): Promise<void> {
    await rename(path, join(trashBin, `${randomUUID()}-${basename(path)}`));
  }

  test('删版本目录（只读的也删得掉）、版本目录、配置和状态、密钥进废纸篓；起停原样按顺序回给编排', async () => {
    const store = await storeWithVersions(intoTrashBin, '0.1.0-beta', '0.2.0-beta');
    const configFile = join(home, 'config.json');
    const stateDirectory = join(home, 'state 目录');
    await writeFile(configFile, '{}');
    const secretFile = join(home, '密钥.json');
    await mkdir(stateDirectory);
    await writeFile(secretFile, '{}');
    const report = await applyDiskEffects(
      store,
      [
        { type: 'stop', id: ID },
        { type: 'delete-version', id: ID, version: '0.1.0-beta' },
        { type: 'trash-version', id: ID, version: '0.2.0-beta' },
        { type: 'trash-data', id: ID },
        { type: 'trash-secrets', id: ID },
        { type: 'start', id: ID, version: '0.1.0-beta' },
      ],
      {
        data: [() => [configFile], () => [stateDirectory, join(home, '不在的')]],
        secrets: () => [secretFile],
      },
    );
    expect(report).toEqual({
      pendingTrash: 0,
      runtimeEffects: [
        { type: 'stop', id: ID },
        { type: 'start', id: ID, version: '0.1.0-beta' },
      ],
    });
    expect(await readdir(join(store.paths.store, ID))).toEqual([]);
    const trashed = (await readdir(trashBin)).map((name) => name.slice(name.indexOf('-', 36) + 1));
    expect(trashed.toSorted()).toEqual(['0.2.0-beta', 'config.json', 'state 目录', '密钥.json']);
  });

  test('移不进废纸篓：挪进 trash-pending/，算进 pendingTrash', async () => {
    const store = await storeWithVersions(refuseTrash);
    const stateDirectory = join(home, 'state 目录');
    await mkdir(stateDirectory);
    const report = await applyDiskEffects(store, [{ type: 'trash-data', id: ID }], {
      data: [() => [stateDirectory]],
      secrets: () => [],
    });
    expect(report.pendingTrash).toBe(1);
    expect(await readdir(store.paths.trashPending)).toHaveLength(1);
  });
});
