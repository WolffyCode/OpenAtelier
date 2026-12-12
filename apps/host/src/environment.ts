import { join } from 'node:path';
import type { AppUpdateSettings, DisabledAppUpdate } from '@openatelier/host-core';
import { appUpdateContextSchema } from '@openatelier/protocol';

/** host 从环境变量里读的全部东西。 */
export interface HostEnvironment {
  /** 数据目录：`OPENATELIER_HOME`，不给时是 `~/.openatelier`。 */
  readonly home: string;
  /** 监听的端口：`OPENATELIER_PORT`，必须给；0 表示随机端口。 */
  readonly port: number;
  /** `OPENATELIER_TEST_CREDENTIAL_FILE`：给了就签一份窗口凭据写进去。 */
  readonly testCredentialFile: string | undefined;
  /**
   * `OPENATELIER_WINDOW_CREDENTIAL`：拉起 host 的一方（Mac 客户端的主进程、开发脚本）给的窗口凭据。
   * 读完就从环境里删掉，插件拉起的进程看不到。
   */
  readonly windowCredential: string | undefined;
  /** 用户的主目录（`HOME`）：文件服务的个人收藏、目录建议从这里开始。 */
  readonly userHome: string;
  /**
   * `OPENATELIER_SAFE_MODE=1`：安全模式，个人插件一个都不起（需求 0107）：host 不起它们的后台部分，经握手的 `safeMode` 告诉页面，
   * 页面也不起它们的前端部分。它是设计第 15.2 节「安全模式那一页」背后的开关：那一页做成以后从那里打开，环境变量是开发、排查时的
   * 入口（需求 0262 定的去留）。读完就从环境里删掉，插件拉起的进程、agent 在里面再起的 host 都不跟着进安全模式。
   */
  readonly isSafeMode: boolean;
  /**
   * `OPENATELIER_APP_VERSION`：软件的完整版本号，由拉起 host 的一方从构建出来的 app.json 读了交过来（需求 0182）；
   * 没给（直接跑入口、测试）是 {@link DEV_APP_VERSION}。读完就从环境里删掉，agent 在里面再起的 host 不会认错版本。
   */
  readonly appVersion: string;
  /**
   * 软件更新怎么查（需求 0225）：`OPENATELIER_UPDATE_CONTEXT`（主进程交来的一行 JSON，去哪查也写在里面）和
   * `OPENATELIER_UPDATE_PROXY`，都由启动器每次显式写。host 不读任何测试变量。没给上下文（开发版、测试 host）就不查。
   */
  readonly appUpdate: AppUpdateSettings | DisabledAppUpdate;
  /**
   * `OPENATELIER_SEEDS_DIRECTORY`：安装包带的插件包在哪（需求 0268），只有打包的应用由主进程给；开发版、测试 host 没有。
   * 读完就从环境里删掉，agent 在里面再起的 host 不会拿去装。
   */
  readonly seedsDirectory: string | undefined;
}

/** 没人告诉版本时的版本号：没打包的开发版。 */
export const DEV_APP_VERSION = '0.0.0-alpha';

const HOME_VARIABLE = 'OPENATELIER_HOME';
const PORT_VARIABLE = 'OPENATELIER_PORT';
const TEST_CREDENTIAL_VARIABLE = 'OPENATELIER_TEST_CREDENTIAL_FILE';
// 这几个不在 USED_VARIABLES 里：读完由 removeUnusedVariables 删掉
const WINDOW_CREDENTIAL_VARIABLE = 'OPENATELIER_WINDOW_CREDENTIAL';
export const SAFE_MODE_VARIABLE = 'OPENATELIER_SAFE_MODE';
const APP_VERSION_VARIABLE = 'OPENATELIER_APP_VERSION';
/** 主进程交来的更新上下文（一行 JSON，`AppUpdateContext`）；启动器按这个名字放。 */
export const UPDATE_CONTEXT_VARIABLE = 'OPENATELIER_UPDATE_CONTEXT';
/** 查更新、下载走的代理（`http://主机:端口`）；启动器按这个名字放。 */
export const UPDATE_PROXY_VARIABLE = 'OPENATELIER_UPDATE_PROXY';
/** 安装包带的插件包在哪（需求 0268）；启动器按这个名字放。 */
export const SEEDS_DIRECTORY_VARIABLE = 'OPENATELIER_SEEDS_DIRECTORY';
export const SAFE_MODE_ON = '1';
const USED_VARIABLES: ReadonlySet<string> = new Set([
  HOME_VARIABLE,
  PORT_VARIABLE,
  TEST_CREDENTIAL_VARIABLE,
]);
const OWN_PREFIX = 'OPENATELIER_';
const DEFAULT_HOME_NAME = '.openatelier';
const MAX_PORT = 65_535;
const PORT_PATTERN = /^\d+$/;

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

function parsePort(value: string | undefined): number {
  if (value === undefined || !PORT_PATTERN.test(value)) {
    throw new Error(`${PORT_VARIABLE} 要给一个 0～${MAX_PORT} 的整数，现在是 ${value ?? '空'}`);
  }
  const port = Number(value);
  if (port > MAX_PORT) {
    throw new Error(`${PORT_VARIABLE} 要给一个 0～${MAX_PORT} 的整数，现在是 ${value}`);
  }
  return port;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON：跟格式不对一样，由 schema 报
    return undefined;
  }
}

/** 主进程交来的更新上下文：没有就不查；格式不对也不查，原因写进状态（界面看得到）。 */
function appUpdateOf(
  environment: Readonly<Record<string, string | undefined>>,
): AppUpdateSettings | DisabledAppUpdate {
  const text = nonEmpty(environment[UPDATE_CONTEXT_VARIABLE]);
  if (text === undefined) {
    return { disabledReason: '开发版、本机打的包不查更新' };
  }
  const context = appUpdateContextSchema.safeParse(parseJson(text));
  if (!context.success) {
    return { disabledReason: `主进程交来的更新上下文不对，这次不查更新：${context.error.message}` };
  }
  return {
    proxy: nonEmpty(environment[UPDATE_PROXY_VARIABLE]),
    context: context.data,
  };
}

/**
 * 读 host 的环境变量。没有默认端口：端口跟浏览器页面的地址绑在一起，由拉起 host 的一方定。
 * @throws `OPENATELIER_PORT` 没给或者不是合法端口时
 */
export function readHostEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  userHome: string,
): HostEnvironment {
  return {
    home: nonEmpty(environment[HOME_VARIABLE]) ?? join(userHome, DEFAULT_HOME_NAME),
    port: parsePort(nonEmpty(environment[PORT_VARIABLE])),
    testCredentialFile: nonEmpty(environment[TEST_CREDENTIAL_VARIABLE]),
    windowCredential: nonEmpty(environment[WINDOW_CREDENTIAL_VARIABLE]),
    userHome,
    isSafeMode: environment[SAFE_MODE_VARIABLE] === SAFE_MODE_ON,
    appVersion: nonEmpty(environment[APP_VERSION_VARIABLE]) ?? DEV_APP_VERSION,
    appUpdate: appUpdateOf(environment),
    seedsDirectory: nonEmpty(environment[SEEDS_DIRECTORY_VARIABLE]),
  };
}

/**
 * 删掉继承来的、这次不用的 `OPENATELIER_*`，免得往下传给插件拉起的进程。
 * `ELECTRON_RUN_AS_NODE` 留着（需求 0182）：Mac 客户端用它让 Electron 自带的 Node 跑 host，引擎再用同一个程序起它的
 * 后台进程，正要它；内部引擎起 agent 和终端时会自己去掉它，agent 跑的 Electron 应用不受影响。
 */
export function removeUnusedVariables(environment: Record<string, string | undefined>): void {
  for (const name of Object.keys(environment)) {
    const isUnusedOwnVariable = name.startsWith(OWN_PREFIX) && !USED_VARIABLES.has(name);
    if (isUnusedOwnVariable) {
      Reflect.deleteProperty(environment, name);
    }
  }
}
