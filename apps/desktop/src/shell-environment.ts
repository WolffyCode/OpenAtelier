import { spawn } from 'node:child_process';

/**
 * 从登录 shell 取环境（需求 0183）：从访达打开的应用只带系统最基本的 PATH，找不到用户自己装的 claude、codex。
 * 用用户的登录 shell 以「交互 + 登录」方式跑一次本程序（Node 方式），把它看到的环境打出来，合进拉起 host 用的环境。
 * 跟 `zsh -ilc` 起调试客户端是一个道理：`-l` 只读 .zprofile，很多人的 PATH 写在 .zshrc 里，要 `-i` 才读。
 */

const START_MARKER = '__OPENATELIER_SHELL_ENV_START__';
const END_MARKER = '__OPENATELIER_SHELL_ENV_END__';
// 经环境变量把程序路径和脚本交给 shell，命令行里不用处理引号
const PROBE_EXECUTABLE_VARIABLE = 'OPENATELIER_SHELL_PROBE';
const PROBE_CODE_VARIABLE = 'OPENATELIER_SHELL_PROBE_CODE';
const PROBE_COMMAND = `"$${PROBE_EXECUTABLE_VARIABLE}" -e "$${PROBE_CODE_VARIABLE}"`;
const PROBE_CODE = `process.stdout.write(${JSON.stringify(START_MARKER)} + JSON.stringify(process.env) + ${JSON.stringify(END_MARKER)})`;
const ELECTRON_AS_NODE_VARIABLE = 'ELECTRON_RUN_AS_NODE';
const OWN_PREFIX = 'OPENATELIER_';

/** 拿登录 shell 的环境要的东西。 */
export interface ShellProbe {
  /** 用户的登录 shell，一般是 `$SHELL`。 */
  readonly shell: string;
  /** 以 Node 方式跑的程序：Mac 客户端自己（带 `ELECTRON_RUN_AS_NODE=1`）。 */
  readonly executable: string;
  readonly timeoutMs: number;
  /** 起 shell 时带的环境：应用现在的环境。 */
  readonly environment: NodeJS.ProcessEnv;
}

/** 拿到的环境，或者拿不到的原因。 */
export type ShellEnvironment =
  | { readonly kind: 'read'; readonly variables: Readonly<Record<string, string>> }
  | { readonly kind: 'failed'; readonly reason: string };

/** 探测时为了让本程序以 Node 方式跑才带上的、我们自己的变量：不从 shell 的结果里拿，照旧用拉起方定的。 */
function isProbeVariable(name: string): boolean {
  return name === ELECTRON_AS_NODE_VARIABLE || name.startsWith(OWN_PREFIX);
}

/**
 * 从探测的输出里取环境：shell 的配置文件可能在前后打别的字，只认两个记号之间的那段 JSON。
 * 没有记号、不是 JSON、不是字符串到字符串的表，都是 undefined。
 */
export function parseShellEnvironment(output: string): Record<string, string> | undefined {
  // 打出来的环境里也有这两个记号（探测脚本本身就在环境变量里），所以开头找第一个、结尾找最后一个
  const start = output.indexOf(START_MARKER);
  const end = output.lastIndexOf(END_MARKER);
  if (start < 0 || end < start) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.slice(start + START_MARKER.length, end));
  } catch {
    // 记号之间不是 JSON：配置文件把输出搅乱了，当没拿到
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const entries = Object.entries(parsed).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === 'string' && !isProbeVariable(entry[0]),
  );
  return Object.fromEntries(entries);
}

/** 跑一次登录 shell 拿环境；超时、退出码不对、输出认不出，都给出原因，不抛错。 */
export function readShellEnvironment(probe: ShellProbe): Promise<ShellEnvironment> {
  return new Promise((resolve) => {
    const child = spawn(probe.shell, ['-ilc', PROBE_COMMAND], {
      env: {
        ...probe.environment,
        [ELECTRON_AS_NODE_VARIABLE]: '1',
        [PROBE_EXECUTABLE_VARIABLE]: probe.executable,
        [PROBE_CODE_VARIABLE]: PROBE_CODE,
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ kind: 'failed', reason: `${String(probe.timeoutMs)} 毫秒还没跑完` });
    }, probe.timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      resolve({ kind: 'failed', reason: `起不来：${error.message}` });
    });
    child.once('close', (exitCode) => {
      clearTimeout(timer);
      const variables = parseShellEnvironment(output);
      if (variables === undefined) {
        resolve({ kind: 'failed', reason: `退出码 ${String(exitCode)}，输出里认不出环境` });
        return;
      }
      resolve({ kind: 'read', variables });
    });
  });
}
