/**
 * 每次启动前把引擎的数据目录（插件的 `ctx.self.dataDir`，出厂清单定在 `$OPENATELIER_HOME/engine/`）准备好：里面是引擎自己的数据、我们生成的
 * config.json、连接密码的明文 secret.json，以及引擎进程的输出。密码每次启动重新生成：引擎配置里只存哈希，
 * 明文只在 host 内存和这个 0600 的文件里，不进环境变量（引擎会把自己的环境变量原样传给每个 agent）。
 */
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hashDaemonPassword } from '@getpaseo/server/auth';
import type { EngineProviderOverride } from './custom-providers.ts';
import { buildEngineConfig } from './engine-config.ts';
import { chooseListenAddress, listenSetting, type EngineListenAddress } from './listen-address.ts';

/** 准备好的引擎目录。 */
export interface PreparedEngineHome {
  readonly engineHome: string;
  readonly listen: EngineListenAddress;
  readonly password: string;
  /** 引擎进程的标准输出和标准错误都写进这个文件。 */
  readonly outputLogPath: string;
}

const CONFIG_FILE_NAME = 'config.json';
const SECRET_FILE_NAME = 'secret.json';
const OUTPUT_LOG_FILE_NAME = 'engine-output.log';
const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const PASSWORD_BYTES = 24;
const JSON_INDENT = 2;

// 引擎把交给它的文件存在数据目录下的这里（引擎的 file-upload/index.ts）
const UPLOADS_DIRECTORY = 'uploads';

/** 引擎存上传文件的目录。 */
export function engineUploadsOf(engineHome: string): string {
  return join(engineHome, UPLOADS_DIRECTORY);
}

/** 引擎配置文件的位置。 */
export function engineConfigPathOf(engineHome: string): string {
  return join(engineHome, CONFIG_FILE_NAME);
}

/** 连接密码明文文件的位置。 */
export function engineSecretPathOf(engineHome: string): string {
  return join(engineHome, SECRET_FILE_NAME);
}

/** 引擎进程输出日志的位置。 */
export function engineOutputLogPathOf(engineHome: string): string {
  return join(engineHome, OUTPUT_LOG_FILE_NAME);
}

async function writePrivateJson(path: string, value: object): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, JSON_INDENT)}\n`, {
    mode: PRIVATE_FILE_MODE,
  });
  // mode 只在新建文件时生效；上次留下的文件权限被改过也要收回来
  await chmod(path, PRIVATE_FILE_MODE);
}

/** 建目录、生成密码、写 secret.json 和 config.json；自己配的模型提供方跟着写进 config.json（需求 0066）。 */
export async function prepareEngineHome(
  engineHome: string,
  customProviders: Readonly<Record<string, EngineProviderOverride>> = {},
): Promise<PreparedEngineHome> {
  await mkdir(engineHome, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const password = randomBytes(PASSWORD_BYTES).toString('base64url');
  const listen = await chooseListenAddress(engineHome);
  await writePrivateJson(engineSecretPathOf(engineHome), { password });
  const config = buildEngineConfig({
    listen: listenSetting(listen),
    passwordHash: hashDaemonPassword(password),
    customProviders,
  });
  await writePrivateJson(engineConfigPathOf(engineHome), config);
  return {
    engineHome,
    listen,
    password,
    outputLogPath: engineOutputLogPathOf(engineHome),
  };
}
