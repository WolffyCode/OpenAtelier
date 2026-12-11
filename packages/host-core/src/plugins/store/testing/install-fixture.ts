// 测试专用（需求 0242）：把一个现构建的夹具直接放进插件仓、记进 installed.json，host 起来时照真的装载路（读插件仓 → 加载前
// 核 → 按版本目录 import）登记它。K3 加、K6 删，换成 packPluginFixture：第 2 版的打包要按新 ctx 记录登记，新 ctx 到 K5、K6
// 才实现，这之前夹具的代码还用现在的 ctx，只能不经记录、由这里现写产物清单。
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  productManifestSchema,
  sourceManifestSchema,
  type PluginKind,
  type PluginPart,
  type ProductManifest,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { MANIFEST_FILE } from '../../package/plugin-package.ts';
import { nextInstalled } from '../installed-record.ts';
import { PluginStore } from '../plugin-store.ts';

/** 现构建好的一个夹具：源清单原样、构建出来的文件（相对路径用 `/`）、有哪几部分。 */
export interface BuiltFixture {
  readonly rawManifest: unknown;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly parts: readonly PluginPart[];
}

const FIXTURE_VERSION = '0.0.0-alpha';
const FIXTURE_COMMIT = 'fixture';

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// 产物清单照源清单拼：静态写的登记原样搬，接口级别按这一版软件的，不经记录登记
function manifestOf(fixture: BuiltFixture): ProductManifest {
  const source = sourceManifestSchema.parse(fixture.rawManifest);
  const contributes = source.contributes ?? {};
  const files = Object.fromEntries(
    [...fixture.files].map(([path, bytes]) => [path, sha256Of(bytes)]),
  );
  const usesPage = fixture.parts.includes('page');
  const usesHost = fixture.parts.some((part) => part !== 'page');
  return productManifestSchema.parse({
    ...source,
    pluginApi: {
      ...(usesPage ? { page: PLUGIN_API_LEVELS.page.level } : {}),
      ...(usesHost ? { host: PLUGIN_API_LEVELS.host.level } : {}),
    },
    parts: fixture.parts,
    registrations: {
      components: contributes.components ?? [],
      cardTypes: contributes.cardTypes ?? [],
      services: [],
      extensionPoints: [],
      extensions: contributes.extensions ?? {},
      commands: contributes.commands ?? [],
      themes: contributes.themes ?? [],
    },
    activation: [],
    inject: { page: [], host: [] },
    imports: { page: {}, host: {} },
    hasNative: false,
    formats: {},
    files,
    fingerprint: `fixture-${source.id}`,
    version: FIXTURE_VERSION,
    build: { commit: FIXTURE_COMMIT, committedAt: new Date().toISOString() },
    changes: [],
  });
}

const SILENT = { warn: () => undefined };

/** `home` 的插件仓的 `installed.json` 在哪：测试要弄坏它时用。 */
export function installedFileOf(home: string): string {
  return new PluginStore({ home, logger: SILENT }).paths.installedFile;
}

/**
 * 把夹具放进 `home` 的插件仓、记成装着、启用（来源 `local`，不签名）。回放进去的版本号。
 * @throws 源清单不合第 2 版、插件仓里已经有这一版、读写盘出错时
 */
export async function installFixture(
  home: string,
  fixture: BuiltFixture,
  kind: PluginKind = 'personal',
): Promise<string> {
  const manifest = manifestOf(fixture);
  const store = new PluginStore({ home, logger: SILENT });
  const staging = await mkdtemp(join(tmpdir(), 'openatelier-fixture-'));
  try {
    for (const [path, bytes] of fixture.files) {
      await mkdir(dirname(join(staging, path)), { recursive: true });
      await writeFile(join(staging, path), bytes);
    }
    await writeFile(join(staging, MANIFEST_FILE), `${JSON.stringify(manifest)}\n`);
    const placed = await store.place(manifest.id, manifest.version, staging);
    if (placed !== 'placed') {
      throw new Error(`插件仓里放不进 ${manifest.id} ${manifest.version}：${placed}`);
    }
  } finally {
    // 测试自己的临时目录；放进去以后原地已经空了
    await rm(staging, { recursive: true, force: true });
  }
  const { state } = await store.read();
  const change = nextInstalled(state, {
    type: 'placed',
    id: manifest.id,
    version: manifest.version,
    fingerprint: manifest.fingerprint,
    kind,
    origin: 'local',
    name: manifest.name,
    confirmedCapabilities: '',
  });
  await store.write(change.state);
  return manifest.version;
}
