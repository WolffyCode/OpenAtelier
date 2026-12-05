/**
 * 找到装好的引擎服务端包。不 import 它：host 只是把它当一个独立进程起起来。启动脚本
 * `dist/scripts/supervisor-entrypoint.js` 不在包的 exports 里，不能直接 resolve，所以先 resolve 包入口，
 * 再往上找到包根目录拼出来。这个位置引擎没有承诺稳定，升级时它挪了，这里第一个报错（README「启动入口」）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** 装好的引擎服务端包。 */
export interface EnginePackage {
  readonly root: string;
  /** 包自己 package.json 里的版本，也就是锁文件钉住、真正装上的那个版本。 */
  readonly version: string;
  readonly supervisorEntrypoint: string;
}

const SERVER_PACKAGE = '@getpaseo/server';
const SUPERVISOR_ENTRYPOINT = 'dist/scripts/supervisor-entrypoint.js';
const MANIFEST_FILE_NAME = 'package.json';

interface PackageManifest {
  readonly name: string;
  readonly version: string;
}

function readManifest(path: string): PackageManifest | undefined {
  const manifest: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof manifest !== 'object' || manifest === null) {
    return undefined;
  }
  const name = 'name' in manifest ? manifest.name : undefined;
  const version = 'version' in manifest ? manifest.version : undefined;
  const isComplete = typeof name === 'string' && typeof version === 'string';
  return isComplete ? { name, version } : undefined;
}

function findPackageRoot(resolvedEntry: string): { root: string; manifest: PackageManifest } {
  let directory = dirname(resolvedEntry);
  while (directory !== dirname(directory)) {
    const manifestPath = join(directory, MANIFEST_FILE_NAME);
    const manifest = existsSync(manifestPath) ? readManifest(manifestPath) : undefined;
    if (manifest?.name === SERVER_PACKAGE) {
      return { root: directory, manifest };
    }
    directory = dirname(directory);
  }
  throw new Error(`从 ${resolvedEntry} 往上找不到引擎服务端包的 package.json`);
}

/** 定位引擎服务端包和它的启动脚本；启动脚本不在了就抛错，写明是哪个版本、找的是哪个位置。 */
export function locateEnginePackage(): EnginePackage {
  const resolvedEntry = createRequire(import.meta.url).resolve(SERVER_PACKAGE);
  const { root, manifest } = findPackageRoot(resolvedEntry);
  const supervisorEntrypoint = join(root, SUPERVISOR_ENTRYPOINT);
  if (!existsSync(supervisorEntrypoint)) {
    throw new Error(
      `引擎 ${manifest.version} 的包里没有启动脚本 ${SUPERVISOR_ENTRYPOINT}：启动入口变了，见 plugins/engine/README.md「启动入口」`,
    );
  }
  return { root, version: manifest.version, supervisorEntrypoint };
}
