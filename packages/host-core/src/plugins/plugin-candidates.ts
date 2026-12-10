import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  bundledPluginsSchema,
  isPluginId,
  readPluginManifest,
  type BundledPlugin,
  type BundledPlugins,
  type ManifestReading,
} from '@openatelier/sdk';
import { systemErrorCodeOf } from '../fs/fs-errors.ts';
import { messageOf } from '../remote/errors.ts';

/**
 * 一个要装的插件（需求 0107）：清单读成了什么、出厂清单里的那一项、有哪几半。插件服务只认它，不管它是从仓库的插件目录
 * 读来的（{@link readPluginCandidates}），还是测试入口在内存里拼的。
 */
export interface PluginCandidate {
  /** 出厂项的 id；第三方是清单里的 id。 */
  readonly id: string;
  /** `plugin.json` 读成了什么；读不出、不是 JSON 也在这里写明。 */
  readonly reading: ManifestReading;
  /** 出厂清单里的那一项；第三方插件没有。 */
  readonly bundled: BundledPlugin | undefined;
  readonly hasClient: boolean;
  /** 只有允许该插件运行时才加载共用声明；没有 shared 入口时省略。 */
  readonly loadShared?: () => Promise<unknown>;
  /** 加载后台半的模块；没有后台半是 undefined。 */
  readonly loadHost: (() => Promise<unknown>) | undefined;
}

/** 去哪找出厂插件。 */
export interface PluginLocations {
  /** 出厂清单 `bundled.json` 的路径。 */
  readonly bundledFile: string;
  /** 出厂插件的目录都在它下面：`openatelier.engine` 在 `<pluginsRoot>/engine/`。 */
  readonly pluginsRoot: string;
}

const MANIFEST_FILE = 'plugin.json';
// 第 ② 步从源码装：入口按目录约定（插件机制设计第 3.1 节）
const HOST_ENTRY = join('src', 'host', 'index.ts');
const SHARED_ENTRY = join('src', 'shared', 'index.ts');
const CLIENT_ENTRY = join('src', 'client', 'index.ts');
const ID_SEPARATOR = '.';

function unreadable(message: string): ManifestReading {
  return {
    ok: false,
    state: 'failed',
    diagnostics: [{ code: 'invalid-manifest', params: { field: '', message } }],
  };
}

async function readJson(path: string): Promise<{ value: unknown } | { problem: string }> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    return { problem: `读不了 ${MANIFEST_FILE}：${messageOf(error)}` };
  }
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { problem: `${MANIFEST_FILE} 不是合法的 JSON：${messageOf(error)}` };
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (systemErrorCodeOf(error) === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function halvesIn(
  directory: string,
): Promise<Pick<PluginCandidate, 'hasClient' | 'loadHost' | 'loadShared'>> {
  const hostEntry = join(directory, HOST_ENTRY);
  const hasHost = await isFile(hostEntry);
  const hostUrl = pathToFileURL(hostEntry).href;
  const sharedEntry = join(directory, SHARED_ENTRY);
  const hasShared = await isFile(sharedEntry);
  const sharedUrl = pathToFileURL(sharedEntry).href;
  return {
    ...(hasShared ? { loadShared: () => import(sharedUrl) } : {}),
    hasClient: await isFile(join(directory, CLIENT_ENTRY)),
    loadHost: hasHost ? () => import(hostUrl) : undefined,
  };
}

// 出厂项的 id 跟清单里的对不上，算清单写错：不然一个目录就能冒充别的出厂插件
function readingOfBundled(read: { value: unknown } | { problem: string }, id: string) {
  if ('problem' in read) {
    return unreadable(read.problem);
  }
  const reading = readPluginManifest(read.value);
  if (reading.ok && reading.manifest.id !== id) {
    return unreadable(`清单里的 id 是 ${reading.manifest.id}，出厂清单里写的是 ${id}`);
  }
  return reading;
}

async function bundledCandidate(
  bundled: BundledPlugin,
  pluginsRoot: string,
): Promise<PluginCandidate> {
  const directory = join(pluginsRoot, bundled.id.slice(bundled.id.indexOf(ID_SEPARATOR) + 1));
  const read = await readJson(join(directory, MANIFEST_FILE));
  return {
    id: bundled.id,
    reading: readingOfBundled(read, bundled.id),
    bundled,
    ...(await halvesIn(directory)),
  };
}

/**
 * 打包进 host 的一个出厂插件（需求 0224）：装好的应用里没有仓库，构建时把清单内联、把两半静态编进 host，
 * 由 {@link packagedCandidateOf} 换成候选。
 */
export interface PackagedPlugin {
  readonly bundled: BundledPlugin;
  /** `plugin.json` 的内容，原样内联。 */
  readonly manifest: unknown;
  readonly hasClient: boolean;
  readonly loadShared?: () => Promise<unknown>;
  readonly loadHost: (() => Promise<unknown>) | undefined;
}

/** 打包进 host 的出厂插件换成候选：清单照样校验，id 跟出厂项对不上照样算清单写错，跟从仓库读的一个规矩。 */
export function packagedCandidateOf(plugin: PackagedPlugin): PluginCandidate {
  return {
    id: plugin.bundled.id,
    reading: readingOfBundled({ value: plugin.manifest }, plugin.bundled.id),
    bundled: plugin.bundled,
    hasClient: plugin.hasClient,
    ...(plugin.loadShared === undefined ? {} : { loadShared: plugin.loadShared }),
    loadHost: plugin.loadHost,
  };
}

/**
 * 读一个第三方插件的目录（开发和测试用；以后的安装从安装目录读）。
 * @throws 清单读不出、或者连 id 都认不出时：不知道是哪个插件，没法报给客户端
 */
export async function readPluginDirectory(directory: string): Promise<PluginCandidate> {
  const read = await readJson(join(directory, MANIFEST_FILE));
  if ('problem' in read) {
    throw new Error(`插件目录 ${directory} 的${read.problem}`);
  }
  const id: unknown =
    typeof read.value === 'object' && read.value !== null ? Reflect.get(read.value, 'id') : '';
  if (typeof id !== 'string' || !isPluginId(id)) {
    throw new Error(`插件目录 ${directory} 的清单里没有合规的 id`);
  }
  return {
    id,
    reading: readPluginManifest(read.value),
    bundled: undefined,
    ...(await halvesIn(directory)),
  };
}

/**
 * 读出厂清单。
 * @throws 读不了、不是 JSON、不合格式（包括格式版本比本机新）时：出厂清单跟软件一起发，它坏了是打包出了错
 */
export async function readBundledPlugins(file: string): Promise<BundledPlugins> {
  const read = await readJson(file);
  if ('problem' in read) {
    throw new Error(`出厂清单 ${file} ${read.problem}`);
  }
  const parsed = bundledPluginsSchema.safeParse(read.value);
  if (!parsed.success) {
    throw new Error(`出厂清单 ${file} 不合格式：${parsed.error.message}`);
  }
  return parsed.data;
}

/**
 * 按出厂清单读出要装的出厂插件。清单读不出的照样给一个候选（插件服务把它标成失败、报给客户端）。
 * @throws 出厂清单坏了时（见 {@link readBundledPlugins}）
 */
export async function readPluginCandidates(locations: PluginLocations): Promise<PluginCandidate[]> {
  const { plugins } = await readBundledPlugins(locations.bundledFile);
  return Promise.all(plugins.map((plugin) => bundledCandidate(plugin, locations.pluginsRoot)));
}
