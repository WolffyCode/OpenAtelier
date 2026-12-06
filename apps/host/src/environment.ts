import { join } from 'node:path';

/** host 从环境变量里读的全部东西。 */
export interface HostEnvironment {
  /** 数据目录：`OPENATELIER_HOME`，不给时是 `~/.openatelier`。 */
  readonly home: string;
  /** 监听的端口：`OPENATELIER_PORT`，必须给；0 表示随机端口。 */
  readonly port: number;
  /** `OPENATELIER_TEST_CREDENTIAL_FILE`：给了就签一份窗口凭据写进去。 */
  readonly testCredentialFile: string | undefined;
  /** 用户的主目录（`HOME`）：文件服务的个人收藏、目录建议从这里开始。 */
  readonly userHome: string;
}

const HOME_VARIABLE = 'OPENATELIER_HOME';
const PORT_VARIABLE = 'OPENATELIER_PORT';
const TEST_CREDENTIAL_VARIABLE = 'OPENATELIER_TEST_CREDENTIAL_FILE';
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
    userHome,
  };
}

/** 删掉继承来的、这次不用的 `OPENATELIER_*`，免得往下传给插件拉起的进程。 */
export function removeUnusedVariables(environment: Record<string, string | undefined>): void {
  for (const name of Object.keys(environment)) {
    if (name.startsWith(OWN_PREFIX) && !USED_VARIABLES.has(name)) {
      Reflect.deleteProperty(environment, name);
    }
  }
}
