import { join } from 'node:path';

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
   * `OPENATELIER_SAFE_MODE=1`：安全模式，第三方插件一个都不起（需求 0107）。读完就从环境里删掉，插件拉起的进程、
   * agent 在里面再起的 host 都不跟着进安全模式。
   */
  readonly isSafeMode: boolean;
}

const HOME_VARIABLE = 'OPENATELIER_HOME';
const PORT_VARIABLE = 'OPENATELIER_PORT';
const TEST_CREDENTIAL_VARIABLE = 'OPENATELIER_TEST_CREDENTIAL_FILE';
// 这两个不在 USED_VARIABLES 里：读完由 removeUnusedVariables 删掉
const WINDOW_CREDENTIAL_VARIABLE = 'OPENATELIER_WINDOW_CREDENTIAL';
const SAFE_MODE_VARIABLE = 'OPENATELIER_SAFE_MODE';
const SAFE_MODE_ON = '1';
const USED_VARIABLES: ReadonlySet<string> = new Set([
  HOME_VARIABLE,
  PORT_VARIABLE,
  TEST_CREDENTIAL_VARIABLE,
]);
const OWN_PREFIX = 'OPENATELIER_';
// Mac 客户端为了用 Electron 自带的 Node 跑 host 才设的；往下传，agent 跑的 Electron 应用（比如 VS Code 的命令行）
// 也会被当成 Node 跑
const ELECTRON_AS_NODE_VARIABLE = 'ELECTRON_RUN_AS_NODE';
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
  };
}

/** 删掉继承来的、这次不用的 `OPENATELIER_*` 和 `ELECTRON_RUN_AS_NODE`，免得往下传给插件拉起的进程。 */
export function removeUnusedVariables(environment: Record<string, string | undefined>): void {
  for (const name of Object.keys(environment)) {
    const isUnusedOwnVariable = name.startsWith(OWN_PREFIX) && !USED_VARIABLES.has(name);
    if (isUnusedOwnVariable || name === ELECTRON_AS_NODE_VARIABLE) {
      Reflect.deleteProperty(environment, name);
    }
  }
}
