// 仓库插件（需求 0242，设计第 12 节）：开发 host 把仓库 plugins/ 下第 2 版清单的插件构建到数据目录的
// plugins/repo-builds/<id>/<代数>/，登记成来源 repo 的插件；改了源码就重新构建、换一个代数。只有开发入口 main.ts import
// 这个文件，打包入口不 import，所以正式包、测试包的 host.js 里没有这段代码（scripts/release/package-checks.ts 按下面的
// REPO_PLUGINS_MARKER 核）。
import { execFile } from 'node:child_process';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  readRepoCandidate,
  type PluginCandidate,
  type RepoBuildFailure,
  type RepoPluginSource,
} from '@openatelier/host-core';

const runFile = promisify(execFile);

/**
 * 构建中的那一代先放这个目录，构建完再改名成代数。名字只在这个文件里有：打包检查在 host.js 里找它，找到就说明仓库插件
 * 这条路进了包（用在代码里的字符串，打包时不会被当成没用的删掉）。
 */
export const REPO_PLUGINS_MARKER = '.openatelier-repo-plugin-building';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PLUGINS_ROOT = join(REPOSITORY_ROOT, 'plugins');
const BUILD_SCRIPT = join(REPOSITORY_ROOT, 'scripts', 'plugins', 'build-repo-plugin.ts');
const SOURCE_MANIFEST_FILE = 'plugin.json';
const SECOND_FORMAT = 2;
/** 每个仓库插件留最近两代：换代时上一代的后台部分还在停，它的代码可能还在按需 import 版本目录里的文件，不能马上删。 */
const KEPT_GENERATIONS = 2;
/** 存一下文件编辑器会连着写好几次，等安静下来再构建。 */
const REBUILD_DELAY_MS = 300;
/** 构建要跑 Vite 和记录子进程，输出可能不少。 */
const MAX_OUTPUT_BYTES = 16_777_216; // 16 MiB
const IGNORED_SEGMENTS = new Set(['node_modules', 'dist', '.turbo']);

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function isSecondFormat(directory: string): Promise<boolean> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(directory, SOURCE_MANIFEST_FILE), 'utf8'));
    return Reflect.get(Object(raw), 'formatVersion') === SECOND_FORMAT;
  } catch (error) {
    // 没有清单的目录（比如 repo-builds 之外的杂物）不是插件，不构建；读得到但坏了的交给 check:plugins 报
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

/** plugins/ 下清单是第 2 版的插件目录；别的不构建（check:plugins 会报 first-format）。 */
async function secondFormatPluginDirectories(): Promise<string[]> {
  const entries = await readdir(PLUGINS_ROOT, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(PLUGINS_ROOT, entry.name));
  const checks = await Promise.all(directories.map((directory) => isSecondFormat(directory)));
  return directories.filter((_, index) => checks[index] === true);
}

/** 一个插件在构建目录下已有的几代，从小到大。 */
async function generationsIn(buildsDirectory: string): Promise<number[]> {
  const entries = await readdir(buildsDirectory, { withFileTypes: true }).catch(
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    },
  );
  return entries
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => Number(entry.name))
    .toSorted((first, second) => first - second);
}

/** 构建一个插件的下一代、删掉更早的，回登记用的候选。代数接着上次往上数：重起 host 也换代数，页面不会拿到旧缓存。 */
class RepoPluginBuilder {
  private readonly buildsRoot: string;

  constructor(home: string) {
    this.buildsRoot = join(home, 'plugins', 'repo-builds');
  }

  async build(directory: string): Promise<PluginCandidate> {
    const staging = join(this.buildsRoot, REPO_PLUGINS_MARKER);
    // 上次构建到一半被杀留下的
    await rm(staging, { recursive: true, force: true });
    const { stdout } = await runFile(
      process.execPath,
      [BUILD_SCRIPT, directory, '--out', staging],
      { cwd: REPOSITORY_ROOT, maxBuffer: MAX_OUTPUT_BYTES },
    );
    const built: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
    const id = String(Reflect.get(Object(built), 'id'));
    const buildsDirectory = join(this.buildsRoot, id);
    const generations = await generationsIn(buildsDirectory);
    const generation = (generations.at(-1) ?? 0) + 1;
    const versionDirectory = join(buildsDirectory, String(generation));
    await mkdir(buildsDirectory, { recursive: true });
    await rename(staging, versionDirectory);
    const staleCount = Math.max(0, generations.length - (KEPT_GENERATIONS - 1));
    for (const stale of generations.slice(0, staleCount)) {
      // 开发数据目录里自己构建出来的旧代，不是用户的东西
      await rm(join(buildsDirectory, String(stale)), { recursive: true, force: true });
    }
    return readRepoCandidate(versionDirectory, generation);
  }
}

function isSourceChange(file: string | null): boolean {
  if (file === null) {
    return true;
  }
  return !file.split(/[\\/]/).some((segment) => IGNORED_SEGMENTS.has(segment));
}

/**
 * 开发入口交给 host 的仓库插件来源：先把 plugins/ 下第 2 版的插件各构建一代，之后盯着它们的源码，改了就重新构建。
 * 同一个时刻只构建一个（构建中的目录只有一个）。
 */
export async function repoPluginsOf(home: string): Promise<RepoPluginSource> {
  const builder = new RepoPluginBuilder(home);
  const directories = await secondFormatPluginDirectories();
  const candidates: PluginCandidate[] = [];
  const failures: RepoBuildFailure[] = [];
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task);
  };
  for (const directory of directories) {
    enqueue(async () => {
      try {
        candidates.push(await builder.build(directory));
      } catch (error) {
        failures.push({ directory, message: messageOf(error) });
      }
    });
  }
  await queue;
  return {
    candidates,
    failures,
    watch(onBuilt, onFailed) {
      const timers = new Map<string, NodeJS.Timeout>();
      const watchers: FSWatcher[] = directories.map((directory) =>
        watch(directory, { recursive: true }, (_event, file) => {
          if (!isSourceChange(file)) {
            return;
          }
          clearTimeout(timers.get(directory));
          timers.set(
            directory,
            setTimeout(() => {
              enqueue(async () => {
                try {
                  onBuilt(await builder.build(directory));
                } catch (error) {
                  onFailed({ directory, message: messageOf(error) });
                }
              });
            }, REBUILD_DELAY_MS),
          );
        }),
      );
      return () => {
        for (const watcher of watchers) {
          watcher.close();
        }
        for (const timer of timers.values()) {
          clearTimeout(timer);
        }
      };
    },
  };
}
